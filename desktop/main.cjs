const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  shell,
  session,
} = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

let mainWindow = null;
let serverProcess = null;
let serverUrl = null;

function getRuntimePaths() {
  if (app.isPackaged) {
    const base = path.join(process.resourcesPath, "runtime");
    return {
      distDir: path.join(base, "dist"),
      serverEntry: path.join(base, "server", "server.mjs"),
    };
  }
  const base = path.join(__dirname, "runtime");
  return {
    distDir: path.join(base, "dist"),
    serverEntry: path.join(base, "server", "server.mjs"),
  };
}

function getSettingsFilePath() {
  return path.join(app.getPath("userData"), "settings.env");
}

function ensureSettingsFile() {
  const userDataDir = app.getPath("userData");
  fs.mkdirSync(userDataDir, { recursive: true });
  const settingsPath = getSettingsFilePath();
  if (!fs.existsSync(settingsPath)) {
    const defaultContent = [
      "# ContextRead 桌面版 AI 配置文件",
      "# 修改保存后，点击菜单栏「设置 -> 重启内置服务」即可立即生效。",
      "",
      "# === 方式一：本地免费 Ollama 模型（默认） ===",
      "# 请先安装 Ollama (https://ollama.com)，然后在命令行执行一次：ollama pull qwen2.5:7b",
      "LLM_PROVIDER=ollama",
      "OLLAMA_BASE_URL=http://127.0.0.1:11434",
      "OLLAMA_MODEL=qwen2.5:7b",
      "",
      "# === 方式二：使用 Gemini API Key（免费额度 / 云端中英语音识别） ===",
      "# 如需使用 Gemini 模型，把上面的 LLM_PROVIDER 改成 gemini，并取消下面这行注释填入 Key：",
      "# GEMINI_API_KEY=在这里填入你的Gemini_API_Key",
      "",
    ].join("\r\n");
    fs.writeFileSync(settingsPath, defaultContent, "utf8");
  }
  return settingsPath;
}

function parseEnvFile(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) vars[key] = val;
  }
  return vars;
}

function stopEmbeddedServer() {
  if (serverProcess && !serverProcess.killed) {
    try {
      serverProcess.kill();
    } catch {
      // ignore cleanup error
    }
  }
  serverProcess = null;
  serverUrl = null;
}

function startEmbeddedServer() {
  stopEmbeddedServer();
  const { distDir, serverEntry } = getRuntimePaths();
  if (!fs.existsSync(serverEntry)) {
    return Promise.reject(
      new Error(
        `未找到内置服务端文件：${serverEntry}\n请先运行 npm run prepare-runtime`
      )
    );
  }

  const userDataDir = app.getPath("userData");
  const settingsPath = ensureSettingsFile();
  const userEnv = parseEnvFile(settingsPath);

  return new Promise((resolve, reject) => {
    let settled = false;
    let stderrLog = "";

    const child = spawn(process.execPath, [serverEntry], {
      cwd: path.dirname(serverEntry),
      env: {
        ...process.env,
        ...userEnv,
        ELECTRON_RUN_AS_NODE: "1",
        NODE_ENV: "production",
        PORT: "0",
        CONTEXTREAD_HOST: "127.0.0.1",
        CONTEXTREAD_DATA_DIR: userDataDir,
        CONTEXTREAD_DIST_DIR: distDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    serverProcess = child;

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(
          new Error(
            `内置服务启动超时。\n${stderrLog.slice(-600) || "无额外错误日志"}`
          )
        );
      }
    }, 20000);

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      const match = text.match(/CONTEXTREAD_READY_URL=(http:\/\/[^\s]+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timeout);
        serverUrl = match[1].trim();
        resolve(serverUrl);
      }
    });

    child.stderr.on("data", (chunk) => {
      stderrLog += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(err);
      }
    });

    child.on("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(
          new Error(
            `内置服务异常退出（code ${code}）。\n${stderrLog.slice(-600)}`
          )
        );
      }
    });
  });
}

function buildMenu() {
  const template = [
    {
      label: "文件",
      submenu: [
        {
          label: "重新加载页面",
          accelerator: "CmdOrCtrl+R",
          click: () => mainWindow?.reload(),
        },
        { type: "separator" },
        { label: "退出", role: "quit" },
      ],
    },
    {
      label: "设置",
      submenu: [
        {
          label: "打开 AI 配置文件 (settings.env)",
          click: () => {
            const settingsPath = ensureSettingsFile();
            shell.openPath(settingsPath);
          },
        },
        {
          label: "重启内置服务（修改配置后点此生效）",
          click: async () => {
            try {
              const url = await startEmbeddedServer();
              if (mainWindow) {
                await mainWindow.loadURL(url);
              }
              dialog.showMessageBox(mainWindow, {
                type: "info",
                title: "配置已生效",
                message: "内置服务已重启并加载最新配置。",
              });
            } catch (err) {
              dialog.showErrorBox(
                "重启失败",
                err instanceof Error ? err.message : String(err)
              );
            }
          },
        },
        { type: "separator" },
        {
          label: "打开本地数据目录（书架与生词库）",
          click: () => {
            shell.openPath(app.getPath("userData"));
          },
        },
      ],
    },
    {
      label: "视图",
      submenu: [
        { label: "放大", role: "zoomIn" },
        { label: "缩小", role: "zoomOut" },
        { label: "重置缩放", role: "resetZoom" },
        { type: "separator" },
        { label: "切换开发者工具", role: "toggleDevTools" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createMainWindow() {
  // Allow microphone access for localhost voice recording
  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      const url = webContents.getURL();
      if (
        url.startsWith("http://127.0.0.1") &&
        (permission === "media" || permission === "audioCapture")
      ) {
        callback(true);
        return;
      }
      callback(false);
    }
  );

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 680,
    title: "ContextRead 实景英语阅读",
    autoHideMenuBar: false,
    backgroundColor: "#FAF7F2",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Open external links (Wikipedia, etc.) in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith("http://127.0.0.1")) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  const url = await startEmbeddedServer();
  await mainWindow.loadURL(url);
}

app.whenReady().then(async () => {
  buildMenu();
  try {
    await createMainWindow();
  } catch (err) {
    dialog.showErrorBox(
      "ContextRead 启动失败",
      err instanceof Error ? err.message : String(err)
    );
    app.quit();
  }
});

app.on("before-quit", () => {
  stopEmbeddedServer();
});

app.on("window-all-closed", () => {
  stopEmbeddedServer();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

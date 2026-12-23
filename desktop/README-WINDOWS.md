# ContextRead Windows 桌面版打包与本地 Ollama 使用指南

## 一、在电脑上打包成真正的 `.exe` 软件

> 只需要打包那台电脑装一次 Node.js；**打包完成后生成的 `.exe` 安装包和便携版无需再装 Node.js，双击即可直接运行。**

1. **安装 Node.js 22 LTS**：前往 https://nodejs.org 下载并安装 22.x 版本。
2. **下载本项目代码**到电脑本地文件夹（例如 `D:\ContextRead`）。
3. **一键打包**：直接双击运行 `desktop\build-windows.bat`。
4. 等待几分钟，自动弹出 `desktop\release\` 文件夹，里面会生成两个软件：
   - `ContextRead Setup 1.0.0.exe`（标准安装版，带桌面快捷方式）
   - `ContextRead-Portable-1.0.0.exe`（绿色便携版，拷贝即用）

---

## 二、安装本地免费 Ollama（推荐 8GB~16GB 内存电脑）

1. 前往官网 https://ollama.com/download 下载 Windows 版 `OllamaSetup.exe`（安装包约 700MB–1GB），一路下一步安装。
2. 打开 Windows 终端（PowerShell 或 CMD），输入一条命令下载中英双语效果最好的免费开源模型：
   - **16GB 内存推荐（约 4.7GB，效果最好）**：
     ```bash
     ollama pull qwen2.5:7b
     ```
   - **8GB 内存推荐（约 2.0GB，更轻更快）**：
     ```bash
     ollama pull qwen2.5:3b
     ```
3. 下载完成后，Ollama 会在 Windows 右下角托盘常驻运行，无需手动启动。

---

## 三、在软件中切换 Ollama 或免费 Gemini API

1. 打开安装好的 **ContextRead** 桌面软件。
2. 默认已自动配置为连接本地 Ollama（`qwen2.5:7b`）。
3. 如需修改模型名称（例如改成 `qwen2.5:3b`）或切换为免费 Gemini API Key：
   - 点击顶部菜单栏 **「设置 → 打开 AI 配置文件 (settings.env)」**
   - 修改保存后，点击 **「设置 → 重启内置服务」** 即可生效。
4. 你的 PDF 书架、学习进度与生词库全部永久保存在本地目录（可通过 **「设置 → 打开本地数据目录」** 随时备份）。

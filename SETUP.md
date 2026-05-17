# SuperBizAgent 启动指南

> 适用于 Windows 环境，macOS/Linux 用户请参考 README.md 中的 Makefile 部分。

## 1. 环境要求

| 组件 | 版本要求 | 说明 |
|------|----------|------|
| Python | 3.11 ~ 3.13 | 不支持 3.10 及以下 |
| Docker Desktop | 最新稳定版 | 用于运行 Milvus 向量数据库 |
| Git | 任意版本 | 克隆项目（可选） |
| 阿里云 DashScope API Key | - | [获取地址](https://bailian.console.aliyun.com/) |

## 2. 获取 API Key

1. 访问 [阿里云百炼控制台](https://bailian.console.aliyun.com/)
2. 进入 **API Key 管理** 页面
3. 创建或复制一个 API Key

## 3. 配置 .env 文件

项目根目录下已有 `.env` 文件，将其中的 `DASHSCOPE_API_KEY` 替换为你的真实 Key：

```ini
# 必填项：替换为你的真实 API Key
DASHSCOPE_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# 以下配置通常无需修改，按需调整即可
DASHSCOPE_API_BASE=https://dashscope.aliyuncs.com/compatible-mode/v1
DASHSCOPE_MODEL=qwen-max
DASHSCOPE_EMBEDDING_MODEL=text-embedding-v4

MILVUS_HOST=localhost
MILVUS_PORT=19530

RAG_TOP_K=3
CHUNK_MAX_SIZE=800
CHUNK_OVERLAP=100

MCP_CLS_URL=http://localhost:8003/mcp
MCP_MONITOR_URL=http://localhost:8004/mcp
```

## 4. 安装依赖

打开 PowerShell 或 CMD，进入项目目录：

```powershell
# 进入项目目录
cd super_biz_agent_py

# 创建虚拟环境
python -m venv .venv

# 激活虚拟环境
.venv\Scripts\activate

# 安装项目依赖（首次安装可能需要 2-5 分钟）
pip install -e .
```

> **可选**：如果安装了 `uv`，可以更快地安装依赖：
> ```powershell
> pip install uv
> uv venv
> .venv\Scripts\activate
> uv pip install -e .
> ```

## 5. 启动服务

项目需要按顺序启动以下 4 个服务：

```
Milvus (Docker)  →  CLS MCP  →  Monitor MCP  →  FastAPI 主服务
```

### 方式一：一键启动（推荐）

直接双击运行 `start-windows.bat`，脚本会自动完成：

1. 检查/创建虚拟环境
2. 安装/更新依赖
3. 启动 Docker Milvus 容器
4. 启动 CLS MCP 服务
5. 启动 Monitor MCP 服务
6. 启动 FastAPI 主服务
7. 自动上传 `aiops-docs/` 目录下的文档到向量库

停止服务：双击 `stop-windows.bat`

### 方式二：手动逐步启动

#### 5.1 启动 Milvus 向量数据库

```powershell
# 确保 Docker Desktop 正在运行，然后执行：
docker compose -f vector-database.yml up -d

# 等待约 10 秒，验证容器状态：
docker ps --filter "name=milvus"
```

你应该看到 4 个运行中的容器：`milvus-standalone`、`milvus-etcd`、`milvus-minio`、`milvus-attu`。

> Milvus 管理界面：http://localhost:8000 （Attu）

#### 5.2 启动 MCP 服务（需要新开 PowerShell 窗口）

**窗口 A — CLS MCP 服务（日志查询）：**

```powershell
.venv\Scripts\activate
python mcp_servers/cls_server.py
```

> 默认监听 `http://localhost:8003/mcp`

**窗口 B — Monitor MCP 服务（监控数据）：**

```powershell
.venv\Scripts\activate
python mcp_servers/monitor_server.py
```

> 默认监听 `http://localhost:8004/mcp`

#### 5.3 启动 FastAPI 主服务（再开一个新窗口）

```powershell
.venv\Scripts\activate
python -m uvicorn app.main:app --host 0.0.0.0 --port 9900
```

#### 5.4 上传文档到向量库（可选）

等服务完全启动后，在新窗口中执行：

```powershell
.venv\Scripts\activate
python -c "import requests, os; [requests.post('http://localhost:9900/api/upload', files={'file': open(f'aiops-docs/{f}', 'rb')}) for f in os.listdir('aiops-docs') if f.endswith('.md')]"
```

## 6. 验证服务

### 健康检查

```powershell
curl http://localhost:9900/health
```

返回示例：
```json
{"status":"healthy","milvus":"connected","version":"1.2.1"}
```

### 访问界面

| 地址 | 说明 |
|------|------|
| http://localhost:9900 | Web 对话界面 |
| http://localhost:9900/docs | FastAPI Swagger 文档 |
| http://localhost:8000 | Milvus Attu 管理界面 |

### 快速测试对话

```powershell
# 普通对话
curl -X POST http://localhost:9900/api/chat -H "Content-Type: application/json" -d '{"Id":"test-001","Question":"你好"}'

# AIOps 智能诊断
curl -X POST http://localhost:9900/api/aiops -H "Content-Type: application/json" -d '{"session_id":"test-001"}' --no-buffer
```

## 7. 停止服务

### 方式一：脚本停止

双击 `stop-windows.bat`

### 方式二：手动停止

```powershell
# 停止 FastAPI 主服务（Ctrl+C）

# 停止 MCP 服务（在各自窗口中 Ctrl+C）

# 停止 Milvus 容器
docker compose -f vector-database.yml down
```

## 8. 常见问题

### 8.1 `DASHSCOPE_API_KEY is not set`

说明 `.env` 文件中的 API Key 没有正确配置。检查：

```powershell
# 确认 .env 文件和内容
type .env | findstr DASHSCOPE_API_KEY
```

确认 Key 不是占位符 `{DashScope_API_KEY}`，而是真实的 `sk-xxx...` 格式。

### 8.2 Milvus 连接失败

```powershell
# 检查容器是否在运行
docker ps --filter "name=milvus"

# 如果容器不存在，重新启动
docker compose -f vector-database.yml up -d

# 如果容器在运行但连接失败，查看日志
docker logs milvus-standalone
```

### 8.3 端口被占用

```powershell
# 查看占用 9900 端口的进程
netstat -ano | findstr :9900

# 强制结束进程（替换 <PID> 为实际进程 ID）
taskkill /F /PID <PID>
```

涉及端口：
- `9900` — FastAPI 主服务
- `8003` — CLS MCP 服务
- `8004` — Monitor MCP 服务
- `19530` — Milvus 向量数据库
- `8000` — Attu (Milvus 管理界面)
- `9000/9001` — MinIO (Milvus 内部存储)

### 8.4 PowerShell 无法执行脚本

```powershell
# 临时允许当前会话执行脚本
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope Process

# 然后再运行
.\start-windows.bat
```

### 8.5 MCP 工具调用为空

MCP 服务是本地的演示实现（`cls_server.py` 和 `monitor_server.py`），提供模拟数据用于开发测试。如果不需要 AIOps 功能，这 2 个服务可以不启动——RAG 对话功能不受影响。

### 8.6 虚拟环境激活后 pip 找不到

```powershell
# 确保使用的是虚拟环境中的 python
where python

# 如果仍指向系统 Python，手动指定路径
.venv\Scripts\python.exe -m pip install -e .
```

## 9. 开发模式

开发时使用热重载模式，修改代码后自动重启：

```powershell
.venv\Scripts\activate
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 9900
```

## 10. 日志查看

```powershell
# FastAPI 服务日志（按天轮转，Loguru 格式）
Get-ChildItem logs\*.log | Sort-Object LastWriteTime -Descending | Select-Object -First 1 | Get-Content -Tail 50

# MCP CLS 服务日志
type mcp_cls.log

# MCP Monitor 服务日志
type mcp_monitor.log
```

## 11. 项目结构速览

```
├── app/                      # Python 后端
│   ├── main.py               # FastAPI 入口
│   ├── config.py             # 配置管理
│   ├── api/                  # API 路由
│   ├── services/             # 业务服务
│   ├── agent/                # Agent 逻辑（AIOps）
│   ├── tools/                # LangChain 工具
│   ├── core/                 # 基础设施（LLM、Milvus）
│   └── models/               # 数据模型
├── static/                   # 前端 SPA
│   ├── index.html
│   ├── app.js
│   └── styles.css
├── mcp_servers/              # MCP 服务
│   ├── cls_server.py         # 日志查询服务
│   └── monitor_server.py     # 监控数据服务
├── aiops-docs/               # 运维知识库 Markdown 文档
├── vector-database.yml       # Milvus Docker Compose
├── start-windows.bat         # Windows 一键启动
├── stop-windows.bat          # Windows 一键停止
├── .env                      # 环境变量配置
└── pyproject.toml            # 项目元数据与依赖
```

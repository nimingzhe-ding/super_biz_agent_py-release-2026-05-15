# SuperBizAgent 功能扩展实施报告

## 实施概述

本次实施完成了 5 个阶段的全部功能扩展，涵盖会话持久化、多格式文件支持、知识库管理页面、RAG 引用溯源和 UI 体验优化。

---

## 阶段一：会话持久化（SQLite）

### 目标

会话数据重启不丢失，支持 localStorage + 后端双写。

### 新建文件

| 文件 | 说明 |
|------|------|
| `app/services/session_db_service.py` | SQLite CRUD 服务（单例，WAL 模式，线程安全） |
| `app/api/session.py` | 会话管理 API 路由 |

### 修改文件

| 文件 | 变更内容 |
|------|----------|
| `app/config.py` | 新增 `sqlite_db_path: str = "./data/sessions.db"` |
| `app/main.py` | 注册 session 路由，lifespan 中初始化 SQLite |

### 数据库 Schema

```sql
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '新对话',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessions_updated_at
ON sessions(updated_at DESC);
```

### API 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/sessions` | 列出会话（分页） |
| POST | `/api/sessions` | 创建会话 |
| PUT | `/api/sessions/{id}` | 更新会话标题 |
| DELETE | `/api/sessions/{id}` | 删除会话 |
| POST | `/api/sessions/sync` | localStorage 与后端合并同步 |

### 前端改动

- `app.js`：DOMContentLoaded 时调用 `syncSessionsWithBackend()` 合并数据
- `saveCurrentChat()`：创建 localStorage 记录后，POST `/api/sessions` 双写后端
- `updateCurrentChatHistory()`：更新 localStorage 后，PUT `/api/sessions/{id}` 双写后端
- `deleteChatHistory()`：`Promise.allSettled` 并行调用 `/api/chat/clear`（清空 MemorySaver）+ `/api/sessions/{id}` DELETE（删除 SQLite 记录）

---

## 阶段二：多格式文件支持

### 目标

支持 PDF、Word(.docx)、图片(OCR) 上传和索引。

### 新建文件

| 文件 | 说明 |
|------|------|
| `app/services/file_extraction_service.py` | 多格式文本提取服务 |

### 修改文件

| 文件 | 变更内容 |
|------|----------|
| `pyproject.toml` | 新增依赖：`PyMuPDF>=1.24.0`、`python-docx>=1.1.0` |
| `app/api/file.py` | `ALLOWED_EXTENSIONS` 扩展，`MAX_FILE_SIZE` 改为 50MB |
| `app/services/vector_index_service.py` | 用 `FileExtractionService` 替换 `path.read_text()`，扩展 glob 模式 |
| `app/services/document_splitter_service.py` | `split_document()` 处理新文件类型 |
| `app/config.py` | 新增 `dashscope_vision_model: str = "qwen-vl-max"`、`dashscope_api_base` |
| `static/index.html` | fileInput accept 扩展 |
| `static/app.js` | `validateFileType()` 支持新扩展名 |

### 提取逻辑

| 格式 | 方案 |
|------|------|
| `.txt` / `.md` | 直接读取 UTF-8 文本 |
| `.pdf` | PyMuPDF (fitz) 逐页提取文本 |
| `.docx` | python-docx 提取段落文本 |
| `.png` / `.jpg` 等 | DashScope qwen-vl-max 视觉模型 OCR |

---

## 阶段三：知识库管理页面

### 目标

独立的知识库管理页面，可浏览/上传/删除文件。

### 新建文件

| 文件 | 说明 |
|------|------|
| `app/api/knowledge.py` | 知识库管理 API 路由 |

### 修改文件

| 文件 | 变更内容 |
|------|----------|
| `app/services/vector_store_manager.py` | 新增 `count_by_source()` 方法统计分块数、`list_sources()` 列出所有源文件 |
| `app/models/response.py` | 新增 `KnowledgeFile`、`KnowledgeFileList` 模型 |
| `app/main.py` | 注册 knowledge 路由 |

### API 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/knowledge/files` | 列出已索引文件（分页） |
| GET | `/api/knowledge/files/{filename}` | 文件详情（分块数等） |
| DELETE | `/api/knowledge/files/{filename}` | 删除文件及向量 |
| POST | `/api/knowledge/upload` | 上传并索引（增强返回信息） |

### 前端 — 侧边栏导航改造

在侧边栏顶部新增两个导航 Tab：「对话」和「知识库」。

```
┌─────────────────┐
│ 智能OnCall助手    │
│ [对话] [知识库]   │  ← 新增导航
│ [新建对话]        │
│ 近期对话...       │
└─────────────────┘
```

### 前端 — 知识库页面

主内容区切换为知识库管理界面：

- 顶部：标题 + 上传按钮
- 拖拽上传区域（虚线边框，支持点击和拖拽）
- 文件列表表格：文件名（含类型图标）、类型、大小、分块数、上传时间、删除按钮
- 上传进度指示（进度条百分比）

### 新增 CSS

| 类名 | 说明 |
|------|------|
| `.sidebar-nav` / `.nav-tab` | 导航 Tab 样式（蓝色下划线激活态） |
| `.knowledge-container` | 知识库页面布局 |
| `.knowledge-drop-zone` | 拖拽上传区域 |
| `.knowledge-file-item` | 文件列表项 |
| `.file-icon-txt/pdf/docx/image` | 按扩展名显示不同颜色图标 |

---

## 阶段四：RAG 引用溯源

### 目标

聊天回答附带参考来源文件名。

### 修改文件

| 文件 | 变更内容 |
|------|----------|
| `app/services/rag_agent_service.py` | 在 `query_stream()` 中拦截 `ToolMessage`，提取 `_file_name` 元数据；yield `sources` 和 `complete` 事件；`query()` 返回值改为 `(answer, sources)` |
| `app/api/chat.py` | SSE 事件处理新增 `sources` 类型；非流式响应包含 `sources` 字段 |
| `static/app.js` | 流式处理中收集 `ragSources`，回答底部渲染引用来源标签 |

### SSE 协议扩展

```json
{"type": "sources", "data": ["cpu_high_usage.md", "memory_high_usage.md"]}
{"type": "done", "data": {"sources": ["cpu_high_usage.md"]}}
```

### 前端渲染

回答消息底部显示引用来源标签：

```
参考来源: [cpu_high_usage.md] [memory_high_usage.md]
```

### 新增 CSS

| 类名 | 说明 |
|------|------|
| `.message-sources` | 来源容器 |
| `.source-chip` | 蓝色圆角标签 |

---

## 阶段五：UI 体验优化

### 5.1 代码块复制按钮

- `app.js`：新增 `addCopyButtons()` 方法，在每个 `<pre>` 块右上角添加「复制」按钮
- 鼠标悬停显示，点击复制代码内容，复制后显示「已复制」反馈
- 在 `addMessage()`、`handleStreamComplete()`、`updateAIOpsMessage()` 中调用

### 5.2 上传进度指示

- 聊天页面文件上传：替换阻塞式全屏遮罩为非阻塞 toast 通知
- 知识库页面：拖拽区域内显示进度条百分比

### 5.3 文件类型图标

- 知识库列表中按扩展名显示不同颜色图标：
  - `.txt` / `.md` → 灰色文档图标
  - `.pdf` → 红色文档图标
  - `.docx` → 蓝色文档图标
  - `.png` / `.jpg` 等 → 绿色图片图标

---

## 新增依赖汇总

| 包 | 版本 | 用途 |
|---|---|---|
| PyMuPDF | >=1.24.0 | PDF 文本提取 |
| python-docx | >=1.1.0 | Word 文档提取 |
| sqlite3 | 标准库 | 会话持久化 |

---

## 文件变更清单

### 新建（4 个后端 + 0 个前端新文件）

| # | 文件 | 说明 |
|---|------|------|
| 1 | `app/services/session_db_service.py` | SQLite 会话持久化服务 |
| 2 | `app/services/file_extraction_service.py` | 多格式文件文本提取服务 |
| 3 | `app/api/session.py` | 会话管理 API |
| 4 | `app/api/knowledge.py` | 知识库管理 API |

### 修改（后端 8 个）

| # | 文件 | 变更要点 |
|---|------|----------|
| 5 | `app/config.py` | 新增 sqlite_db_path、dashscope_vision_model、dashscope_api_base |
| 6 | `app/main.py` | 注册 session/knowledge 路由，初始化 SQLite |
| 7 | `app/api/file.py` | 扩展 ALLOWED_EXTENSIONS，增大 MAX_FILE_SIZE |
| 8 | `app/api/chat.py` | SSE 新增 sources 事件，非流式返回 sources |
| 9 | `app/services/vector_index_service.py` | 使用 FileExtractionService，扩展 glob |
| 10 | `app/services/document_splitter_service.py` | 处理新文件类型 |
| 11 | `app/services/vector_store_manager.py` | 新增 count_by_source、list_sources |
| 12 | `app/services/rag_agent_service.py` | 提取 ToolMessage 来源，query 返回 (answer, sources) |

### 修改（后端模型 1 个）

| # | 文件 | 变更要点 |
|---|------|----------|
| 13 | `app/models/response.py` | 新增 KnowledgeFile、KnowledgeFileList |

### 修改（前端 3 个）

| # | 文件 | 变更要点 |
|---|------|----------|
| 14 | `static/index.html` | 侧边栏导航 Tab、知识库页面、扩展 fileInput |
| 15 | `static/app.js` | 页面切换、知识库管理、代码复制、来源引用、会话同步 |
| 16 | `static/styles.css` | 导航 Tab、知识库页面、代码复制按钮、来源标签样式 |

### 修改（配置 1 个）

| # | 文件 | 变更要点 |
|---|------|----------|
| 17 | `pyproject.toml` | 新增 PyMuPDF、python-docx 依赖 |

---

## 验证方式

| 阶段 | 验证步骤 |
|------|----------|
| 阶段一 | 新建对话 → 检查 SQLite 中有记录 → 重启服务 → 会话列表仍在；删除对话 → SQLite 和 MemorySaver 同时清除 |
| 阶段二 | 上传 PDF/Word/图片 → 向量库中有对应分块 → 问答可引用内容 |
| 阶段三 | 知识库页面可见文件列表 → 可删除文件 → 拖拽上传生效 |
| 阶段四 | 提问触发 RAG 检索后 → 回答底部显示参考来源标签 |
| 阶段五 | 代码块悬停出现复制按钮 → 上传有 toast 提示 → 文件列表有类型图标 |

---

## 技术细节

### 会话持久化

- SQLite 使用 WAL 模式和 `busy_timeout=5000` 保证并发安全
- `SessionDBService` 采用线程本地存储（`threading.local()`）实现线程隔离
- 同步策略：前端 DOMContentLoaded 时将 localStorage 数据 POST 到 `/api/sessions/sync`，后端按 `updated_at` 时间戳取新值合并

### 多格式文件提取

- PDF 使用 PyMuPDF（fitz）逐页提取文本，支持扫描件文字
- Word 使用 python-docx 提取段落文本
- 图片使用 DashScope qwen-vl-max 视觉模型进行 OCR，通过 OpenAI 兼容 API 调用
- 提取的文本统一通过 `DocumentSplitterService` 分块后存入 Milvus

### RAG 引用溯源

- 知识检索工具 `retrieve_knowledge` 使用 `response_format="content_and_artifact"` 返回文档列表
- `RagAgentService` 在流式处理中拦截 `ToolMessage` 类型的 token，从 `artifact` 属性中提取 `_file_name` 元数据
- 同时从 ToolMessage 的 content 文本中通过正则匹配 `来源:` 字段作为补充
- 收集的来源列表通过 `sources` SSE 事件实时发送给前端

### 前端架构

- 页面切换通过 `display: none/flex` 控制聊天容器和知识库容器的可见性
- 知识库文件列表使用 CSS Grid 布局（6 列：文件名、类型、大小、分块数、时间、操作）
- 代码复制按钮使用 `navigator.clipboard.writeText` API，绝对定位在 `<pre>` 块右上角
- 上传进度使用 `setInterval` 模拟进度条，实际上传通过 `FormData` + `fetch` 完成

---

## 代码质量优化

在初始实施后进行了以下代码质量优化：

| 文件 | 优化内容 |
|------|----------|
| `static/app.js` | `saveCurrentChat()` 新增 POST `/api/sessions` 双写后端 |
| `static/app.js` | `updateCurrentChatHistory()` 新增 PUT `/api/sessions/{id}` 双写后端 |
| `static/app.js` | `deleteChatHistory()` 改为 `Promise.allSettled` 并行调用 MemorySaver 清空 + SQLite 删除 |
| `app/services/rag_agent_service.py` | `import re` 从循环内部移至文件顶部 |
| `app/api/knowledge.py` | 移除未使用的 `import os`、`from typing import Optional` |
| `app/services/file_extraction_service.py` | 移除未使用的 `import io`、`from typing import Optional` |

// SuperBizAgent 前端应用

// ── 自定义错误类型 ──────────────────────────────────────────
class AIOpsError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AIOpsError';
    }
}

// ── 常量配置 ────────────────────────────────────────────────
const CONFIG = {
    API_BASE_URL: (() => {
        const loc = window.location;
        return `${loc.protocol}//${loc.hostname}:9900/api`;
    })(),
    MAX_CHAT_HISTORIES: 50,
    MAX_MESSAGE_LENGTH: 10000,
    MAX_TITLE_LENGTH: 30,
    MAX_FILE_SIZE: 50 * 1024 * 1024,
    ALLOWED_EXTENSIONS: ['txt', 'md', 'markdown', 'pdf', 'docx', 'png', 'jpg', 'jpeg', 'bmp', 'gif'],
    NOTIFICATION_DURATION: 3000,
    COPY_BUTTON_RESTORE: 2000,
    MODE_NAMES: { quick: '快速', stream: '流式' },
    DEBUG: false,  // 设置为 true 开启调试日志，生产环境应为 false
};

// 调试日志辅助
const debugLog = (...args) => { if (CONFIG.DEBUG) console.log(...args); };

class SuperBizAgentApp {
    constructor() {
        this.apiBaseUrl = CONFIG.API_BASE_URL;
        this.currentMode = 'quick';
        this.sessionId = this.generateSessionId();
        this.isStreaming = false;
        this.abortController = null;
        this.currentChatHistory = [];
        this.chatHistories = this.loadChatHistories();
        this.isCurrentChatFromHistory = false;
        this.currentPage = 'chat';

        // 全局引用，供 inline onclick 使用
        window._app = this;

        this.initializeElements();
        this.bindEvents();
        this.updateUI();
        this.initMarkdown();
        this.checkAndSetCentered();
        this.renderChatHistory();
        this.syncSessionsWithBackend();
    }

    // 初始化Markdown配置
    initMarkdown() {
        // 等待 marked 库加载完成
        const checkMarked = () => {
            if (typeof marked !== 'undefined') {
                try {
                    // 配置marked选项
                    marked.setOptions({
                        breaks: true,  // 支持GFM换行
                        gfm: true,     // 启用GitHub风格的Markdown
                        headerIds: false,
                        mangle: false
                    });

                    // 配置代码高亮
                    if (typeof hljs !== 'undefined') {
                        marked.setOptions({
                            highlight: function(code, lang) {
                                if (lang && hljs.getLanguage(lang)) {
                                    try {
                                        return hljs.highlight(code, { language: lang }).value;
                                    } catch (err) {
                                        console.error('代码高亮失败:', err);
                                    }
                                }
                                return code;
                            }
                        });
                    }
                    debugLog('Markdown 渲染库初始化成功');
                } catch (e) {
                    console.error('Markdown 配置失败:', e);
                }
            } else {
                // 如果 marked 还没加载，等待一段时间后重试
                setTimeout(checkMarked, 100);
            }
        };
        checkMarked();
    }

    // 安全地渲染 Markdown
    renderMarkdown(content) {
        if (!content) return '';
        
        // 检查 marked 是否可用
        if (typeof marked === 'undefined') {
            console.warn('marked 库未加载，使用纯文本显示');
            return this.escapeHtml(content);
        }
        
        try {
            const html = marked.parse(content);
            if (typeof DOMPurify !== 'undefined') {
                return DOMPurify.sanitize(html, {
                    USE_PROFILES: { html: true },
                    ADD_ATTR: ['target', 'rel']
                });
            }
            return this.escapeHtml(content);
        } catch (e) {
            console.error('Markdown 渲染失败:', e);
            return this.escapeHtml(content);
        }
    }

    // 高亮代码块
    highlightCodeBlocks(container) {
        if (typeof hljs !== 'undefined' && container) {
            try {
                container.querySelectorAll('pre code').forEach((block) => {
                    if (!block.classList.contains('hljs')) {
                        hljs.highlightElement(block);
                    }
                });
            } catch (e) {
                console.error('代码高亮失败:', e);
            }
        }
    }

    // 初始化DOM元素
    initializeElements() {
        // 侧边栏元素
        this.sidebar = document.querySelector('.sidebar');
        this.newChatBtn = document.getElementById('newChatBtn');
        this.aiOpsSidebarBtn = document.getElementById('aiOpsSidebarBtn');

        // 导航 Tab
        this.navTabChat = document.getElementById('navTabChat');
        this.navTabKnowledge = document.getElementById('navTabKnowledge');
        this.navTabSkills = document.getElementById('navTabSkills');

        // 输入区域元素
        this.messageInput = document.getElementById('messageInput');
        this.sendButton = document.getElementById('sendButton');
        this.toolsBtn = document.getElementById('toolsBtn');
        this.toolsMenu = document.getElementById('toolsMenu');
        this.uploadFileItem = document.getElementById('uploadFileItem');
        this.modeSelectorBtn = document.getElementById('modeSelectorBtn');
        this.modeDropdown = document.getElementById('modeDropdown');
        this.currentModeText = document.getElementById('currentModeText');
        this.fileInput = document.getElementById('fileInput');

        // 聊天区域元素
        this.chatMessages = document.getElementById('chatMessages');
        this.loadingOverlay = document.getElementById('loadingOverlay');
        this.chatContainer = document.querySelector('.chat-container');
        this.welcomeGreeting = document.getElementById('welcomeGreeting');
        this.chatHistoryList = document.getElementById('chatHistoryList');

        // 知识库页面元素
        this.knowledgeContainer = document.getElementById('knowledgeContainer');
        this.knowledgeUploadBtn = document.getElementById('knowledgeUploadBtn');
        this.knowledgeDropZone = document.getElementById('knowledgeDropZone');
        this.knowledgeFileInput = document.getElementById('knowledgeFileInput');
        this.knowledgeFileList = document.getElementById('knowledgeFileList');
        this.knowledgeUploadProgress = document.getElementById('knowledgeUploadProgress');
        this.knowledgeProgressFill = document.getElementById('knowledgeProgressFill');
        this.knowledgeProgressText = document.getElementById('knowledgeProgressText');
        this.knowledgeUrlInput = document.getElementById('knowledgeUrlInput');
        this.knowledgeUrlTitle = document.getElementById('knowledgeUrlTitle');
        this.knowledgeUrlSubmit = document.getElementById('knowledgeUrlSubmit');

        // 技能管理页面元素
        this.skillsContainer = document.getElementById('skillsContainer');
        this.skillsGrid = document.getElementById('skillsGrid');
        this.skillSearchInput = document.getElementById('skillSearchInput');
        this.skillSearchBtn = document.getElementById('skillSearchBtn');
        this.skillCategoryFilter = document.getElementById('skillCategoryFilter');
        this.skillGithubSearchBtn = document.getElementById('skillGithubSearchBtn');
        this.skillCreateBtn = document.getElementById('skillCreateBtn');
        this.githubSearchModal = document.getElementById('githubSearchModal');
        this.githubSearchInput = document.getElementById('githubSearchInput');
        this.githubSearchSubmit = document.getElementById('githubSearchSubmit');
        this.githubSearchResults = document.getElementById('githubSearchResults');
        this.githubSearchClose = document.getElementById('githubSearchClose');
        this.skillCreateModal = document.getElementById('skillCreateModal');
        this.skillCreateClose = document.getElementById('skillCreateClose');
        this.skillFormSubmit = document.getElementById('skillFormSubmit');
        this.skillDetailModal = document.getElementById('skillDetailModal');
        this.skillDetailClose = document.getElementById('skillDetailClose');

        // 移动端侧边栏
        this.sidebarToggle = document.getElementById('sidebarToggle');
        this.sidebarOverlay = document.getElementById('sidebarOverlay');

        // 初始化时检查是否需要居中
        this.checkAndSetCentered();
    }

    // 绑定事件监听器
    bindEvents() {
        // 新建对话
        if (this.newChatBtn) {
            this.newChatBtn.addEventListener('click', () => this.newChat());
        }

        // AI Ops按钮
        if (this.aiOpsSidebarBtn) {
            this.aiOpsSidebarBtn.addEventListener('click', () => this.triggerAIOps());
        }

        // 导航 Tab 切换
        if (this.navTabChat) {
            this.navTabChat.addEventListener('click', () => this.switchPage('chat'));
        }
        if (this.navTabKnowledge) {
            this.navTabKnowledge.addEventListener('click', () => this.switchPage('knowledge'));
        }
        if (this.navTabSkills) {
            this.navTabSkills.addEventListener('click', () => this.switchPage('skills'));
        }

        // 模式选择下拉菜单
        if (this.modeSelectorBtn) {
            this.modeSelectorBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleModeDropdown();
            });
        }

        // 下拉菜单项点击
        const dropdownItems = document.querySelectorAll('.dropdown-item');
        dropdownItems.forEach(item => {
            item.addEventListener('click', (e) => {
                const mode = item.getAttribute('data-mode');
                this.selectMode(mode);
                this.closeModeDropdown();
            });
        });

        // 点击外部关闭下拉菜单
        document.addEventListener('click', (e) => {
            if (!this.modeSelectorBtn.contains(e.target) &&
                !this.modeDropdown.contains(e.target)) {
                this.closeModeDropdown();
            }
        });

        // 发送消息
        if (this.sendButton) {
            this.sendButton.addEventListener('click', () => {
                if (this.isStreaming) {
                    this.stopStreaming();
                } else {
                    this.sendMessage();
                }
            });
        }

        if (this.messageInput) {
            this.messageInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    this.sendMessage();
                }
            });
        }

        // 工具按钮和菜单
        if (this.toolsBtn) {
            this.toolsBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleToolsMenu();
            });
        }

        // 工具菜单项点击事件
        if (this.uploadFileItem) {
            this.uploadFileItem.addEventListener('click', () => {
                if (this.fileInput) {
                    this.fileInput.click();
                }
                this.closeToolsMenu();
            });
        }

        // 点击外部关闭工具菜单
        document.addEventListener('click', (e) => {
            if (this.toolsBtn && this.toolsMenu &&
                !this.toolsBtn.contains(e.target) &&
                !this.toolsMenu.contains(e.target)) {
                this.closeToolsMenu();
            }
        });

        if (this.fileInput) {
            this.fileInput.addEventListener('change', (e) => this.handleFileSelect(e));
        }

        // 知识库页面事件
        if (this.knowledgeUploadBtn) {
            this.knowledgeUploadBtn.addEventListener('click', () => {
                if (this.knowledgeFileInput) this.knowledgeFileInput.click();
            });
        }
        if (this.knowledgeFileInput) {
            this.knowledgeFileInput.addEventListener('change', (e) => this.handleKnowledgeFileUpload(e));
        }
        if (this.knowledgeDropZone) {
            this.knowledgeDropZone.addEventListener('click', () => {
                if (this.knowledgeFileInput) this.knowledgeFileInput.click();
            });
            this.knowledgeDropZone.addEventListener('dragover', (e) => {
                e.preventDefault();
                this.knowledgeDropZone.classList.add('drag-over');
            });
            this.knowledgeDropZone.addEventListener('dragleave', () => {
                this.knowledgeDropZone.classList.remove('drag-over');
            });
            this.knowledgeDropZone.addEventListener('drop', (e) => {
                e.preventDefault();
                this.knowledgeDropZone.classList.remove('drag-over');
                if (e.dataTransfer.files.length > 0) {
                    this.uploadKnowledgeFile(e.dataTransfer.files[0]);
                }
            });
        }
        if (this.knowledgeUrlSubmit) {
            this.knowledgeUrlSubmit.addEventListener('click', () => this.submitKnowledgeUrl());
        }
        if (this.knowledgeUrlInput) {
            this.knowledgeUrlInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') this.submitKnowledgeUrl();
            });
        }

        // 移动端侧边栏
        if (this.sidebarToggle && this.sidebar) {
            this.sidebarToggle.addEventListener('click', () => this.toggleSidebar());
        }
        if (this.sidebarOverlay) {
            this.sidebarOverlay.addEventListener('click', () => this.closeSidebar());
        }

        // 技能管理事件
        if (this.skillSearchBtn) {
            this.skillSearchBtn.addEventListener('click', () => this.searchSkills());
        }
        if (this.skillSearchInput) {
            this.skillSearchInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') this.searchSkills();
            });
        }
        if (this.skillCategoryFilter) {
            this.skillCategoryFilter.addEventListener('change', () => this.loadSkills());
        }
        if (this.skillGithubSearchBtn) {
            this.skillGithubSearchBtn.addEventListener('click', () => this.openGithubSearchModal());
        }
        if (this.githubSearchClose) {
            this.githubSearchClose.addEventListener('click', () => this.closeGithubSearchModal());
        }
        if (this.githubSearchSubmit) {
            this.githubSearchSubmit.addEventListener('click', () => this.searchGithubSkills());
        }
        if (this.githubSearchInput) {
            this.githubSearchInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') this.searchGithubSkills();
            });
        }
        if (this.skillCreateBtn) {
            this.skillCreateBtn.addEventListener('click', () => this.openCreateSkillModal());
        }
        if (this.skillCreateClose) {
            this.skillCreateClose.addEventListener('click', () => this.closeCreateSkillModal());
        }
        if (this.skillFormSubmit) {
            this.skillFormSubmit.addEventListener('click', () => this.createSkill());
        }
        if (this.skillDetailClose) {
            this.skillDetailClose.addEventListener('click', () => this.closeSkillDetailModal());
        }

        // Click outside modal content to close
        if (this.githubSearchModal) {
            this.githubSearchModal.addEventListener('click', (e) => {
                if (e.target === this.githubSearchModal) this.closeGithubSearchModal();
            });
        }
        if (this.skillCreateModal) {
            this.skillCreateModal.addEventListener('click', (e) => {
                if (e.target === this.skillCreateModal) this.closeCreateSkillModal();
            });
        }
        if (this.skillDetailModal) {
            this.skillDetailModal.addEventListener('click', (e) => {
                if (e.target === this.skillDetailModal) this.closeSkillDetailModal();
            });
        }
    }

    // 切换工具菜单显示/隐藏
    toggleToolsMenu() {
        if (this.toolsMenu && this.toolsBtn) {
            const wrapper = this.toolsBtn.closest('.tools-btn-wrapper');
            if (wrapper) {
                wrapper.classList.toggle('active');
            }
        }
    }

    // 关闭工具菜单
    closeToolsMenu() {
        if (this.toolsMenu && this.toolsBtn) {
            const wrapper = this.toolsBtn.closest('.tools-btn-wrapper');
            if (wrapper) {
                wrapper.classList.remove('active');
            }
        }
    }

    // 新建对话
    newChat() {
        if (this.isStreaming) {
            this.showNotification('请等待当前对话完成后再新建对话', 'warning');
            return;
        }
        
        // 如果当前有对话内容，且不是从历史记录加载的，才保存为新的历史对话
        // 如果是从历史记录加载的，只需要更新该历史记录
        if (this.currentChatHistory.length > 0) {
            if (this.isCurrentChatFromHistory) {
                // 当前对话是从历史记录加载的，更新该历史记录
                this.updateCurrentChatHistory();
            } else {
                // 当前对话是新对话，保存为新的历史对话
                this.saveCurrentChat();
            }
        }
        
        // 停止所有进行中的操作
        this.isStreaming = false;
        
        // 清空输入框
        if (this.messageInput) {
            this.messageInput.value = '';
        }
        
        // 清空当前对话历史
        this.currentChatHistory = [];
        
        // 重置标记
        this.isCurrentChatFromHistory = false;
        
        // 清空聊天记录
        if (this.chatMessages) {
            this.chatMessages.innerHTML = '';
        }
        
        // 生成新的会话ID
        this.sessionId = this.generateSessionId();
        
        // 重置模式为快速
        this.currentMode = 'quick';
        this.updateUI();
        
        // 重新设置居中样式（确保对话框居中显示）
        this.checkAndSetCentered();
        
        // 确保容器有过渡动画
        if (this.chatContainer) {
            this.chatContainer.style.transition = 'all 0.5s ease';
        }
        
        // 更新历史对话列表
        this.renderChatHistory();
    }
    
    // 保存当前对话到历史记录（新建）
    saveCurrentChat() {
        if (this.currentChatHistory.length === 0) {
            return;
        }
        
        // 检查是否已存在相同ID的历史记录
        const existingIndex = this.chatHistories.findIndex(h => h.id === this.sessionId);
        if (existingIndex !== -1) {
            // 如果已存在，更新而不是新建
            this.updateCurrentChatHistory();
            return;
        }
        
        // 获取对话标题（使用第一条用户消息的前30个字符）
        const firstUserMessage = this.currentChatHistory.find(msg => msg.type === 'user');
        const title = firstUserMessage ? 
            (firstUserMessage.content.substring(0, CONFIG.MAX_TITLE_LENGTH) + (firstUserMessage.content.length > CONFIG.MAX_TITLE_LENGTH ? '...' : '')) :
            '新对话';
        
        const chatHistory = {
            id: this.sessionId,
            title: title,
            messages: [...this.currentChatHistory],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        
        // 添加到历史记录列表的开头
        this.chatHistories.unshift(chatHistory);
        
        // 限制历史记录数量（最多保存50条）
        if (this.chatHistories.length > CONFIG.MAX_CHAT_HISTORIES) {
            this.chatHistories = this.chatHistories.slice(0, CONFIG.MAX_CHAT_HISTORIES);
        }
        
        // 保存到localStorage
        this.saveChatHistories();

        // 双写后端
        fetch(`${this.apiBaseUrl}/sessions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: this.sessionId, title: title }),
        }).catch(e => console.warn('后端创建会话失败（非致命）:', e));
    }

    // 更新当前对话的历史记录
    updateCurrentChatHistory() {
        if (this.currentChatHistory.length === 0) {
            return;
        }
        
        const existingIndex = this.chatHistories.findIndex(h => h.id === this.sessionId);
        if (existingIndex === -1) {
            // 如果不存在，调用保存方法
            this.saveCurrentChat();
            return;
        }
        
        // 更新现有的历史记录
        const history = this.chatHistories[existingIndex];
        history.messages = [...this.currentChatHistory];
        history.updatedAt = new Date().toISOString();
        
        // 如果标题需要更新（第一条消息改变了）
        const firstUserMessage = this.currentChatHistory.find(msg => msg.type === 'user');
        if (firstUserMessage) {
            const newTitle = firstUserMessage.content.substring(0, CONFIG.MAX_TITLE_LENGTH) + (firstUserMessage.content.length > CONFIG.MAX_TITLE_LENGTH ? '...' : '');
            if (history.title !== newTitle) {
                history.title = newTitle;
            }
        }
        
        // 保存到localStorage
        this.saveChatHistories();

        // 双写后端
        const msgCount = this.currentChatHistory.length;
        fetch(`${this.apiBaseUrl}/sessions/${this.sessionId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: history.title, message_count: msgCount }),
        }).catch(e => console.warn('后端更新会话失败（非致命）:', e));
    }

    // 加载历史对话列表
    loadChatHistories() {
        try {
            const stored = localStorage.getItem('chatHistories');
            if (!stored) return [];
            return JSON.parse(stored);
        } catch (e) {
            console.error('加载历史对话失败:', e);
            // 尝试清除损坏的数据
            try { localStorage.removeItem('chatHistories'); } catch (_) { /* ignore */ }
            return [];
        }
    }

    // 保存历史对话列表到localStorage（带容量保护）
    saveChatHistories() {
        // 截断长消息以节省空间
        const truncated = this.chatHistories.map(h => ({
            ...h,
            messages: h.messages.map(m => ({
                ...m,
                content: typeof m.content === 'string' && m.content.length > CONFIG.MAX_MESSAGE_LENGTH
                    ? m.content.substring(0, CONFIG.MAX_MESSAGE_LENGTH) + '...'
                    : m.content
            }))
        }));

        try {
            const data = JSON.stringify(truncated);
            // 估算大小，超过 4MB 时减少历史数量
            if (data.length > 4 * 1024 * 1024) {
                const reduced = truncated.slice(0, Math.floor(truncated.length / 2));
                localStorage.setItem('chatHistories', JSON.stringify(reduced));
                this.chatHistories = reduced;
                this.showNotification('对话历史已清理以释放存储空间', 'info');
                return;
            }
            localStorage.setItem('chatHistories', data);
        } catch (e) {
            // QuotaExceededError: 逐步减少历史直到能存入
            if (e.name === 'QuotaExceededError' || e.code === 22) {
                let saved = false;
                for (let keep = truncated.length; keep > 0; keep--) {
                    try {
                        localStorage.setItem('chatHistories', JSON.stringify(truncated.slice(0, keep)));
                        this.chatHistories = truncated.slice(0, keep);
                        this.showNotification('存储空间不足，已移除部分旧对话', 'warning');
                        saved = true;
                        break;
                    } catch (_) {
                        continue;
                    }
                }
                if (!saved) {
                    try { localStorage.removeItem('chatHistories'); } catch (_) { /* ignore */ }
                    this.chatHistories = [];
                    console.error('localStorage 已满，所有对话历史已清除');
                }
                return;
            }
            console.error('保存历史对话失败:', e);
        }
    }
    
    // 渲染历史对话列表
    renderChatHistory() {
        if (!this.chatHistoryList) {
            return;
        }
        
        this.chatHistoryList.innerHTML = '';
        
        if (this.chatHistories.length === 0) {
            return;
        }
        
        this.chatHistories.forEach((history, index) => {
            const historyItem = document.createElement('div');
            historyItem.className = 'history-item';
            historyItem.dataset.historyId = history.id;
            
            historyItem.innerHTML = `
                <div class="history-item-content">
                    <span class="history-item-title">${this.escapeHtml(history.title)}</span>
                </div>
                <button class="history-item-delete" data-history-id="${history.id}" title="删除">
                    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M18 6L6 18M6 6L18 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                    </svg>
                </button>
            `;
            
            // 点击历史项加载对话
            historyItem.addEventListener('click', (e) => {
                if (!e.target.closest('.history-item-delete')) {
                    this.loadChatHistory(history.id);
                }
            });
            
            // 删除历史对话
            const deleteBtn = historyItem.querySelector('.history-item-delete');
            deleteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.deleteChatHistory(history.id);
            });
            
            this.chatHistoryList.appendChild(historyItem);
        });
    }
    
    // 加载历史对话
    async loadChatHistory(historyId) {
        const history = this.chatHistories.find(h => h.id === historyId);
        if (!history) {
            return;
        }
        
        // 如果当前有对话内容，且不是同一个对话，先保存
        if (this.currentChatHistory.length > 0 && this.sessionId !== historyId) {
            if (this.isCurrentChatFromHistory) {
                // 如果当前对话也是从历史记录加载的，更新它
                this.updateCurrentChatHistory();
            } else {
                // 如果当前对话是新对话，保存为新历史
                this.saveCurrentChat();
            }
        }
        
        try {
            // 从后端获取会话历史
            const response = await fetch(`/api/chat/session/${historyId}`);
            if (response.ok) {
                const data = await response.json();
                const backendHistory = data.history || [];
                
                // 更新会话ID
                this.sessionId = history.id;
                this.isCurrentChatFromHistory = true;
                
                // 清空并重新渲染消息
                if (this.chatMessages) {
                    this.chatMessages.innerHTML = '';
                    
                    // 如果后端有历史记录，使用后端的
                    if (backendHistory.length > 0) {
                        this.currentChatHistory = [];
                        backendHistory.forEach(msg => {
                            // 后端返回格式: {role: "user|assistant", content: "...", timestamp: "..."}
                            const messageType = msg.role === 'user' ? 'user' : 'bot';
                            this.addMessage(messageType, msg.content, false, false);
                        });
                    } else {
                        // 否则使用localStorage的历史记录
                        this.currentChatHistory = [...history.messages];
                        history.messages.forEach(msg => {
                            this.addMessage(msg.type, msg.content, false, false);
                        });
                    }
                }
            } else {
                // 如果后端请求失败，使用localStorage的历史记录
                console.warn('从后端加载历史失败，使用本地缓存');
                this.sessionId = history.id;
                this.currentChatHistory = [...history.messages];
                this.isCurrentChatFromHistory = true;
                
                if (this.chatMessages) {
                    this.chatMessages.innerHTML = '';
                    history.messages.forEach(msg => {
                        this.addMessage(msg.type, msg.content, false, false);
                    });
                }
            }
        } catch (error) {
            console.error('加载会话历史失败:', error);
            // 出错时使用localStorage的历史记录
            this.sessionId = history.id;
            this.currentChatHistory = [...history.messages];
            this.isCurrentChatFromHistory = true;
            
            if (this.chatMessages) {
                this.chatMessages.innerHTML = '';
                history.messages.forEach(msg => {
                    this.addMessage(msg.type, msg.content, false, false);
                });
            }
        }
        
        // 更新UI
        this.checkAndSetCentered();
        this.renderChatHistory();
    }
    
    // 删除历史对话
    async deleteChatHistory(historyId) {
        try {
            // 并行调用：清空 MemorySaver 会话 + 删除 SQLite 会话记录
            const [clearRes, deleteRes] = await Promise.allSettled([
                fetch(`${this.apiBaseUrl}/chat/clear`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ session_id: historyId }),
                }),
                fetch(`${this.apiBaseUrl}/sessions/${historyId}`, {
                    method: 'DELETE',
                }),
            ]);

            // 只要有一个成功即可
            const clearOk = clearRes.status === 'fulfilled' && clearRes.value.ok;
            const deleteOk = deleteRes.status === 'fulfilled' && deleteRes.value.ok;

            if (!clearOk && !deleteOk) {
                throw new Error('删除会话失败');
            }

            // 从本地存储中删除
            this.chatHistories = this.chatHistories.filter(h => h.id !== historyId);
            this.saveChatHistories();
            this.renderChatHistory();

            // 如果删除的是当前对话，清空当前对话
            if (this.sessionId === historyId) {
                this.currentChatHistory = [];
                if (this.chatMessages) {
                    this.chatMessages.innerHTML = '';
                }
                this.sessionId = this.generateSessionId();
                this.checkAndSetCentered();
            }

            this.showNotification('会话已删除', 'success');
        } catch (error) {
            console.error('删除历史对话失败:', error);
            this.showNotification('删除失败: ' + error.message, 'error');
        }
    }

    // 切换模式下拉菜单
    toggleModeDropdown() {
        if (this.modeSelectorBtn && this.modeDropdown) {
            const wrapper = this.modeSelectorBtn.closest('.mode-selector-wrapper');
            if (wrapper) {
                wrapper.classList.toggle('active');
            }
        }
    }

    // 关闭模式下拉菜单
    closeModeDropdown() {
        if (this.modeSelectorBtn && this.modeDropdown) {
            const wrapper = this.modeSelectorBtn.closest('.mode-selector-wrapper');
            if (wrapper) {
                wrapper.classList.remove('active');
            }
        }
    }

    // 选择模式
    selectMode(mode) {
        if (this.isStreaming) {
            this.showNotification('请等待当前对话完成后再切换模式', 'warning');
            return;
        }
        
        this.currentMode = mode;
        this.updateUI();
        this.showNotification(`已切换到${CONFIG.MODE_NAMES[mode]}模式`, 'info');
    }

    // 更新UI
    updateUI() {
        // 更新模式选择器显示
        if (this.currentModeText) {
            this.currentModeText.textContent = CONFIG.MODE_NAMES[this.currentMode] || '快速';
        }
        
        // 更新下拉菜单选中状态
        const dropdownItems = document.querySelectorAll('.dropdown-item');
        dropdownItems.forEach(item => {
            const mode = item.getAttribute('data-mode');
            if (mode === this.currentMode) {
                item.classList.add('active');
            } else {
                item.classList.remove('active');
            }
        });
        
        // 更新发送按钮状态（流式中变为停止按钮）
        if (this.sendButton) {
            if (this.isStreaming) {
                this.sendButton.classList.add('stop-mode');
                this.sendButton.title = '停止生成';
            } else {
                this.sendButton.classList.remove('stop-mode');
                this.sendButton.title = '发送';
            }
        }

        // 更新输入框状态
        if (this.messageInput) {
            this.messageInput.disabled = this.isStreaming;
            if (this.isStreaming) {
                this.messageInput.placeholder = 'AI 正在回复中...';
            } else {
                this.messageInput.placeholder = '问问智能OnCall助手';
            }
        }
    }

    // 生成随机会话ID
    generateSessionId() {
        return 'session_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now();
    }

    // 发送消息
    async sendMessage() {
        let message = '';
        if (this.messageInput) {
            message = this.messageInput.value.trim();
        }
        
        if (!message) {
            this.showNotification('请输入消息内容', 'warning');
            return;
        }

        if (this.isStreaming) {
            this.showNotification('请等待当前对话完成', 'warning');
            return;
        }

        // 显示用户消息
        this.addMessage('user', message);
        
        // 清空输入框
        if (this.messageInput) {
            this.messageInput.value = '';
        }

        // 设置发送状态
        this.isStreaming = true;
        this.updateUI();

        try {
            if (this.currentMode === 'quick') {
                await this.sendQuickMessage(message);
            } else if (this.currentMode === 'stream') {
                await this.sendStreamMessage(message);
            }
        } catch (error) {
            console.error('发送消息失败:', error);
            this.addMessage('assistant', '抱歉，发送消息时出现错误：' + error.message);
        } finally {
            this.isStreaming = false;
            this.updateUI();
            
            // 如果当前对话是从历史记录加载的，更新历史记录
            if (this.isCurrentChatFromHistory && this.currentChatHistory.length > 0) {
                this.updateCurrentChatHistory();
                this.renderChatHistory(); // 更新历史对话列表显示
            }
        }
    }

    // 发送快速消息（普通对话）
    async sendQuickMessage(message) {
        // 添加等待提示消息
        const loadingMessage = this.addLoadingMessage('正在思考...');
        
        try {
            const response = await fetch(`${this.apiBaseUrl}/chat`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    Id: this.sessionId,
                    Question: message
                })
            });

            if (!response.ok) {
                throw new Error(`HTTP错误: ${response.status}`);
            }

            const data = await response.json();
            console.log('[sendQuickMessage] 响应数据:', JSON.stringify(data));
            
            // 移除等待提示消息
            if (loadingMessage && loadingMessage.parentNode) {
                loadingMessage.parentNode.removeChild(loadingMessage);
            }
            
            // 统一响应格式：检查 data.code 或 data.message 判断请求是否成功
            if (data.code === 200 || data.message === 'success') {
                // data.data 是 ChatResponse 对象
                const chatResponse = data.data;
                
                if (chatResponse && chatResponse.success) {
                    // 成功：添加实际响应消息（即使 answer 为空也显示）
                    const answer = chatResponse.answer || '（无回复内容）';
                    const sources = chatResponse.sources || [];
                    this.addMessage('assistant', answer, false, true, sources);
                } else if (chatResponse && chatResponse.errorMessage) {
                    // 业务错误
                    throw new Error(chatResponse.errorMessage);
                } else {
                    // 兜底：尝试显示任何可用内容
                    const fallbackAnswer = chatResponse?.answer || chatResponse?.errorMessage || '服务返回了空内容';
                    this.addMessage('assistant', fallbackAnswer);
                }
            } else {
                // HTTP 成功但业务失败
                throw new Error(data.message || '请求失败');
            }
        } catch (error) {
            // 出错时也要移除等待提示消息
            if (loadingMessage && loadingMessage.parentNode) {
                loadingMessage.parentNode.removeChild(loadingMessage);
            }
            throw error;
        }
    }

    // 发送流式消息
    async sendStreamMessage(message) {
        try {
            this.abortController = new AbortController();
            const response = await fetch(`${this.apiBaseUrl}/chat_stream`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    Id: this.sessionId,
                    Question: message
                }),
                signal: this.abortController.signal,
            });

            if (!response.ok) {
                throw new Error(`HTTP错误: ${response.status}`);
            }
            
            // 创建助手消息元素
            const assistantMessageElement = this.addMessage('assistant', '', true);
            let fullResponse = '';
            let ragSources = [];

            // 处理流式响应
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let currentEvent = '';

            try {
                while (true) {
                    const { done, value } = await reader.read();
                    
                    if (done) {
                        // 流结束，使用统一的处理方法
                        this.handleStreamComplete(assistantMessageElement, fullResponse, ragSources);
                        break;
                    }

                    // 解码数据并添加到缓冲区
                    buffer += decoder.decode(value, { stream: true });
                    
                    // 按行分割处理
                    const lines = buffer.split('\n');
                    // 保留最后一行（可能不完整）
                    buffer = lines.pop() || '';
                    
                    for (const line of lines) {
                        if (line.trim() === '') continue;
                        
                        debugLog('[SSE] 收到行:', line);
                        
                        // 解析SSE格式
                        if (line.startsWith('id:')) {
                            debugLog('[SSE] 解析到ID');
                            continue;
                        } else if (line.startsWith('event:')) {
                            // 兼容 "event:message" 和 "event: message" 两种格式
                            currentEvent = line.substring(6).trim();
                            debugLog('[SSE] 解析到事件类型:', currentEvent);
                            // 注意：后端统一使用 "message" 事件名，真正的类型在 data 的 JSON 中
                            continue;
                        } else if (line.startsWith('data:')) {
                            // 兼容 "data:xxx" 和 "data: xxx" 两种格式
                            const rawData = line.substring(5).trim();
                            debugLog('[SSE] 解析到数据, currentEvent:', currentEvent, ', rawData:', rawData);
                            
                            // 兼容旧格式 [DONE] 标记
                            if (rawData === '[DONE]') {
                                // 流结束标记，将内容转换为Markdown渲染
                                this.handleStreamComplete(assistantMessageElement, fullResponse);
                                return;
                            }
                            
                            // 处理 SSE 数据
                            try {
                                // 尝试解析为 SseMessage 格式的 JSON
                                const sseMessage = JSON.parse(rawData);
                                debugLog('[SSE] 解析JSON成功:', sseMessage);
                                
                                if (sseMessage && typeof sseMessage.type === 'string') {
                                    if (sseMessage.type === 'content') {
                                        const content = sseMessage.data || '';
                                        fullResponse += content;

                                        // 实时渲染 Markdown
                                        if (assistantMessageElement) {
                                            const messageContent = assistantMessageElement.querySelector('.message-content');
                                            messageContent.innerHTML = this.renderMarkdown(fullResponse);
                                            // 重新附加工具调用指示器
                                            this.attachToolCallIndicators(assistantMessageElement);
                                            this.highlightCodeBlocks(messageContent);
                                            this.scrollToBottom();
                                        }
                                    } else if (sseMessage.type === 'tool_call') {
                                        const tcData = sseMessage.data || {};
                                        if (assistantMessageElement) {
                                            if (tcData.status === 'start') {
                                                this.showToolCallIndicator(assistantMessageElement, tcData.tool, 'running');
                                            } else if (tcData.status === 'end') {
                                                this.showToolCallIndicator(assistantMessageElement, tcData.tool, 'done');
                                            }
                                        }
                                    } else if (sseMessage.type === 'sources') {
                                        // 收集 RAG 引用来源
                                        if (Array.isArray(sseMessage.data)) {
                                            ragSources = [...new Set([...ragSources, ...sseMessage.data])];
                                        }
                                    } else if (sseMessage.type === 'done') {
                                        debugLog('[SSE] 收到done标记，流结束');
                                        // Extract sources from done data if present
                                        if (sseMessage.data && sseMessage.data.sources) {
                                            ragSources = [...new Set([...ragSources, ...sseMessage.data.sources])];
                                        }
                                        this.handleStreamComplete(assistantMessageElement, fullResponse, ragSources);
                                        return;
                                    } else if (sseMessage.type === 'error') {
                                        console.error('[SSE调试] 收到错误:', sseMessage.data);
                                        if (assistantMessageElement) {
                                            const messageContent = assistantMessageElement.querySelector('.message-content');
                                            messageContent.innerHTML = this.renderMarkdown('错误: ' + (sseMessage.data || '未知错误'));
                                        }
                                        return;
                                    }
                                } else {
                                    // 不是标准 SseMessage 格式，尝试兼容处理
                                    debugLog('[SSE] 非标准格式，尝试兼容处理');
                                    fullResponse += rawData;
                                    if (assistantMessageElement) {
                                        const messageContent = assistantMessageElement.querySelector('.message-content');
                                        messageContent.innerHTML = this.renderMarkdown(fullResponse);
                                        this.highlightCodeBlocks(messageContent);
                                        this.scrollToBottom();
                                    }
                                }
                            } catch (e) {
                                // JSON 解析失败，尝试兼容旧格式
                                debugLog('[SSE] JSON解析失败，使用兼容模式:', e.message);
                                if (rawData === '') {
                                    fullResponse += '\n';
                                } else {
                                    fullResponse += rawData;
                                }
                                
                                if (assistantMessageElement) {
                                    const messageContent = assistantMessageElement.querySelector('.message-content');
                                    messageContent.innerHTML = this.renderMarkdown(fullResponse);
                                    this.highlightCodeBlocks(messageContent);
                                    this.scrollToBottom();
                                }
                            }
                        }
                    }
                }
            } finally {
                reader.releaseLock();
            }
        } catch (error) {
            if (error.name === 'AbortError') {
                // User-initiated stop, keep partial content
                if (assistantMessageElement) {
                    assistantMessageElement.classList.remove('streaming');
                    const messageContent = assistantMessageElement.querySelector('.message-content');
                    if (messageContent) {
                        messageContent.innerHTML = this.renderMarkdown(fullResponse || '已停止生成');
                        this.highlightCodeBlocks(messageContent);
                    }
                }
                // Save partial response to chat history
                if (fullResponse) {
                    this.currentChatHistory.push({
                        type: 'assistant',
                        content: fullResponse,
                        timestamp: new Date().toISOString()
                    });
                    this.updateCurrentChatHistory();
                }
            } else {
                throw error;
            }
        }
    }

    // 添加消息到聊天界面
    addMessage(type, content, isStreaming = false, saveToHistory = true, sources = []) {
        // 检查是否是第一条消息，如果是则移除居中样式
        const isFirstMessage = this.chatMessages && this.chatMessages.querySelectorAll('.message').length === 0;

        // 保存消息到当前对话历史（如果不是流式消息且需要保存）
        if (!isStreaming && saveToHistory && content) {
            this.currentChatHistory.push({
                type: type,
                content: content,
                timestamp: new Date().toISOString()
            });
        }

        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${type}${isStreaming ? ' streaming' : ''}`;

        // 如果是assistant消息，添加头像图标
        if (type === 'assistant') {
            const messageAvatar = document.createElement('div');
            messageAvatar.className = 'message-avatar';
            messageAvatar.innerHTML = `
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" fill="white"/>
                </svg>
            `;
            messageDiv.appendChild(messageAvatar);
        }

        // 创建消息内容包装器
        const messageContentWrapper = document.createElement('div');
        messageContentWrapper.className = 'message-content-wrapper';

        const messageContent = document.createElement('div');
        messageContent.className = 'message-content';

        // 如果是assistant消息且不是流式消息，使用Markdown渲染
        if (type === 'assistant' && !isStreaming) {
            messageContent.innerHTML = this.renderMarkdown(content);
            // 高亮代码块
            this.highlightCodeBlocks(messageContent);
            // 添加代码复制按钮
            this.addCopyButtons(messageContent);
        } else {
            // 用户消息或流式消息使用纯文本
            messageContent.textContent = content;
        }

        messageContentWrapper.appendChild(messageContent);

        // 添加引用来源
        if (type === 'assistant' && sources && sources.length > 0) {
            const sourcesDiv = document.createElement('div');
            sourcesDiv.className = 'message-sources';
            sourcesDiv.innerHTML = '<span class="message-sources-label">参考来源:</span>' +
                sources.map(s => `<span class="source-chip">${this.escapeHtml(s)}</span>`).join('');
            messageContentWrapper.appendChild(sourcesDiv);
        }

        messageDiv.appendChild(messageContentWrapper);

        if (this.chatMessages) {
            this.chatMessages.appendChild(messageDiv);

            // 如果是第一条消息，移除居中样式并添加动画
            if (isFirstMessage && this.chatContainer) {
                this.chatContainer.classList.remove('centered');
                // 添加动画类
                this.chatContainer.style.transition = 'all 0.5s ease';
            }

            this.scrollToBottom();
        }

        return messageDiv;
    }

    // 添加带加载动画的消息
    addLoadingMessage(content) {
        const messageDiv = document.createElement('div');
        messageDiv.className = 'message assistant';

        // 添加头像图标
        const messageAvatar = document.createElement('div');
        messageAvatar.className = 'message-avatar';
        messageAvatar.innerHTML = `
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" fill="white"/>
            </svg>
        `;
        messageDiv.appendChild(messageAvatar);

        // 创建消息内容包装器
        const messageContentWrapper = document.createElement('div');
        messageContentWrapper.className = 'message-content-wrapper';

        const messageContent = document.createElement('div');
        messageContent.className = 'message-content loading-message-content';
        
        // 创建文本和动画容器
        const textSpan = document.createElement('span');
        textSpan.textContent = content;
        
        // 创建旋转动画图标
        const loadingIcon = document.createElement('span');
        loadingIcon.className = 'loading-spinner-icon';
        loadingIcon.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z" fill="currentColor" opacity="0.2"/>
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.54 0 3-.36 4.28-1l-1.5-2.6C13.64 19.62 12.84 20 12 20c-4.41 0-8-3.59-8-8s3.59-8 8-8c.84 0 1.64.38 2.18 1l1.5-2.6C13 2.36 12.54 2 12 2z" fill="currentColor"/>
            </svg>
        `;
        
        messageContent.appendChild(textSpan);
        messageContent.appendChild(loadingIcon);
        messageContentWrapper.appendChild(messageContent);
        messageDiv.appendChild(messageContentWrapper);

        if (this.chatMessages) {
            this.chatMessages.appendChild(messageDiv);
            
            // 如果是第一条消息，移除居中样式
            const isFirstMessage = this.chatMessages.querySelectorAll('.message').length === 1;
            if (isFirstMessage && this.chatContainer) {
                this.chatContainer.classList.remove('centered');
                this.chatContainer.style.transition = 'all 0.5s ease';
            }
            
            this.scrollToBottom();
        }

        return messageDiv;
    }
    
    // 检查并设置居中样式
    checkAndSetCentered() {
        if (this.chatMessages && this.chatContainer) {
            const hasMessages = this.chatMessages.querySelectorAll('.message').length > 0;
            if (!hasMessages) {
                this.chatContainer.classList.add('centered');
            } else {
                this.chatContainer.classList.remove('centered');
            }
        }
    }

    // 滚动到底部
    scrollToBottom() {
        if (this.chatMessages) {
            this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
        }
    }

    stopStreaming() {
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        this.isStreaming = false;
        this.updateUI();
    }

    // 处理流式传输完成
    handleStreamComplete(assistantMessageElement, fullResponse, sources = []) {
        if (assistantMessageElement) {
            assistantMessageElement.classList.remove('streaming');
            const messageContent = assistantMessageElement.querySelector('.message-content');
            if (messageContent) {
                messageContent.innerHTML = this.renderMarkdown(fullResponse);
                // 高亮代码块
                this.highlightCodeBlocks(messageContent);
                // 添加代码复制按钮
                this.addCopyButtons(messageContent);
            }

            // 添加引用来源
            if (sources && sources.length > 0) {
                const wrapper = assistantMessageElement.querySelector('.message-content-wrapper');
                if (wrapper && !wrapper.querySelector('.message-sources')) {
                    const sourcesDiv = document.createElement('div');
                    sourcesDiv.className = 'message-sources';
                    sourcesDiv.innerHTML = '<span class="message-sources-label">参考来源:</span>' +
                        sources.map(s => `<span class="source-chip">${this.escapeHtml(s)}</span>`).join('');
                    wrapper.appendChild(sourcesDiv);
                }
            }
        }
        // 保存流式消息到历史记录
        if (fullResponse) {
            this.currentChatHistory.push({
                type: 'assistant',
                content: fullResponse,
                timestamp: new Date().toISOString()
            });
            // 如果当前对话是从历史记录加载的，更新历史记录
            if (this.isCurrentChatFromHistory) {
                this.updateCurrentChatHistory();
                this.renderChatHistory();
            }
        }
    }

    // 自定义确认弹窗（替代原生 confirm）
    showConfirm(message, danger = false) {
        return new Promise((resolve) => {
            const modal = document.getElementById('confirmModal');
            const messageEl = document.getElementById('confirmModalMessage');
            const okBtn = document.getElementById('confirmModalOK');
            const cancelBtn = document.getElementById('confirmModalCancel');
            if (!modal || !messageEl || !okBtn || !cancelBtn) {
                resolve(confirm(message)); // fallback to native
                return;
            }
            messageEl.textContent = message;
            if (danger) {
                okBtn.classList.add('danger');
            } else {
                okBtn.classList.remove('danger');
            }
            modal.style.display = 'flex';

            const cleanup = () => {
                modal.style.display = 'none';
                okBtn.removeEventListener('click', onOk);
                cancelBtn.removeEventListener('click', onCancel);
            };
            const onOk = () => { cleanup(); resolve(true); };
            const onCancel = () => { cleanup(); resolve(false); };

            okBtn.addEventListener('click', onOk);
            cancelBtn.addEventListener('click', onCancel);
        });
    }

    // 显示通知
    showNotification(message, type = 'info') {
        // 创建通知元素
        const notification = document.createElement('div');
        notification.className = `notification ${type}`;
        notification.textContent = message;
        notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 15px 20px;
            border-radius: 8px;
            color: white;
            font-weight: 500;
            z-index: 10000;
            animation: slideIn 0.3s ease;
            max-width: 300px;
        `;

        // 根据类型设置颜色（Google Material Design配色）
        const colors = {
            info: '#1a73e8',
            success: '#34a853',
            warning: '#fbbc04',
            error: '#ea4335'
        };
        notification.style.backgroundColor = colors[type] || colors.info;

        // 添加到页面
        document.body.appendChild(notification);

        // 自动移除
        setTimeout(() => {
            notification.style.animation = 'slideOut 0.3s ease';
            setTimeout(() => {
                if (notification.parentNode) {
                    notification.parentNode.removeChild(notification);
                }
            }, 300);
        }, CONFIG.NOTIFICATION_DURATION);
    }

    // 处理文件选择
    handleFileSelect(event) {
        const file = event.target.files[0];
        if (file) {
            // 验证文件格式
            if (!this.validateFileType(file)) {
                this.showNotification('支持的格式: TXT, MD, PDF, DOCX, PNG, JPG, BMP, GIF', 'error');
                this.fileInput.value = '';
                return;
            }
            this.uploadFile(file);
        }
    }

    // 验证文件类型
    validateFileType(file) {
        const fileName = file.name.toLowerCase();
        return CONFIG.ALLOWED_EXTENSIONS.some(ext => fileName.endsWith('.' + ext));
    }

    // 上传文件到知识库
    async uploadFile(file) {
        // 再次验证文件类型（双重保险）
        if (!this.validateFileType(file)) {
            this.showNotification('支持的格式: TXT, MD, PDF, DOCX, PNG, JPG, BMP, GIF', 'error');
            return;
        }

        // 验证文件大小
        if (file.size > CONFIG.MAX_FILE_SIZE) {
            this.showNotification('文件大小不能超过50MB', 'error');
            return;
        }

        // 非阻塞 toast 提示
        this.showNotification(`正在上传: ${file.name}...`, 'info');

        try {
            // 创建 FormData
            const formData = new FormData();
            formData.append('file', file);

            // 发送上传请求
            const response = await fetch(`${this.apiBaseUrl}/upload`, {
                method: 'POST',
                body: formData
            });

            if (!response.ok) {
                throw new Error(`HTTP错误: ${response.status}`);
            }

            const data = await response.json();

            if ((data.code === 200 || data.message === 'success') && data.data) {
                // 在聊天界面显示上传成功消息
                const successMessage = `${file.name} 上传到知识库成功`;
                this.addMessage('assistant', successMessage, false, true);
                this.showNotification(`${file.name} 上传成功`, 'success');
            } else {
                throw new Error(data.message || '上传失败');
            }
        } catch (error) {
            console.error('文件上传失败:', error);
            this.showNotification('文件上传失败: ' + error.message, 'error');
        } finally {
            // 清空文件输入
            if (this.fileInput) {
                this.fileInput.value = '';
            }
        }
    }

    // 格式化文件大小
    formatFileSize(bytes) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
    }

    // 发送智能运维请求（SSE 流式模式）
    async sendAIOpsRequest(loadingMessageElement) {
        this.abortController = new AbortController();
        try {
            const response = await fetch(`${this.apiBaseUrl}/aiops`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    session_id: this.sessionId
                }),
                signal: this.abortController.signal
            });

            if (!response.ok) {
                throw new Error(`HTTP错误: ${response.status}`);
            }

            let fullResponse = '';
            let planSteps = [];      // 计划步骤列表
            let executedSteps = [];  // 已执行步骤 [{step, result}]
            let currentToolName = ''; // 当前工具名

            // 处理 SSE 流式响应
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let currentEvent = 'message'; // 默认事件类型为 message

            try {
                while (true) {
                    const { done, value } = await reader.read();
                    
                    if (done) {
                        // 流结束，更新最终内容
                        if (fullResponse) {
                            debugLog('AIOps流结束，更新最终内容，长度:', fullResponse.length);
                            this.updateAIOpsMessage(loadingMessageElement, fullResponse, executedSteps);
                        }
                        break;
                    }

                    // 解码数据并添加到缓冲区
                    buffer += decoder.decode(value, { stream: true });
                    
                    // 按行分割处理
                    const lines = buffer.split('\n');
                    // 保留最后一行（可能不完整）
                    buffer = lines.pop() || '';
                    
                    for (const line of lines) {
                        if (line.trim() === '') continue;
                        
                        debugLog('[AIOps] 收到行:', line);
                        
                        // 解析 SSE 格式
                        if (line.startsWith('id:')) {
                            continue;
                        } else if (line.startsWith('event:')) {
                            currentEvent = line.substring(6).trim();
                            debugLog('[AIOps] 事件类型:', currentEvent);
                            continue;
                        } else if (line.startsWith('data:')) {
                            const rawData = line.substring(5).trim();
                            debugLog('[AIOps] 数据:', rawData, ', currentEvent:', currentEvent);
                            
                            // 解析可能包含多个JSON对象的数据
                            const processJsonMessages = (data) => {
                                const jsonPattern = /\{"type"\s*:\s*"[^"]+"\s*,\s*"data"\s*:\s*(?:"[^"]*"|null)\}/g;
                                const matches = data.match(jsonPattern);
                                
                                if (matches && matches.length > 0) {
                                    debugLog('[AIOps] 匹配到', matches.length, '个JSON对象');
                                    for (const jsonStr of matches) {
                                        try {
                                            const sseMessage = JSON.parse(jsonStr);
                                            if (sseMessage.type === 'content') {
                                                fullResponse += sseMessage.data || '';
                                            } else if (sseMessage.type === 'plan') {
                                                // 记录计划步骤
                                                planSteps = (sseMessage.plan || []).map((step, i) => ({
                                                    index: i + 1,
                                                    text: step,
                                                    status: 'pending'
                                                }));
                                                const planText = `\n\n## 📋 执行计划\n${sseMessage.message}\n\n`;
                                                fullResponse += planText;
                                            } else if (sseMessage.type === 'step_complete') {
                                                // 记录已完成的步骤
                                                if (planSteps.length > 0) {
                                                    const completedIndex = executedSteps.length;
                                                    if (completedIndex < planSteps.length) {
                                                        planSteps[completedIndex].status = 'done';
                                                        planSteps[completedIndex].result = sseMessage.result_preview || '';
                                                    }
                                                }
                                                executedSteps.push({
                                                    step: sseMessage.current_step || sseMessage.message,
                                                    result: sseMessage.result_preview || ''
                                                });
                                                const stepText = `\n✅ ${sseMessage.message}\n`;
                                                fullResponse += stepText;
                                            } else if (sseMessage.type === 'status') {
                                                // 处理状态更新事件
                                                const statusText = `\n⏳ ${sseMessage.message}\n`;
                                                fullResponse += statusText;
                                            } else if (sseMessage.type === 'report') {
                                                // 处理最终报告事件 - 流式输出
                                                debugLog('AIOps最终报告生成');
                                                const reportText = `\n\n## 🎯 诊断报告\n\n${sseMessage.report || ''}\n`;
                                                fullResponse += reportText;
                                            } else if (sseMessage.type === 'complete') {
                                                // 处理完成事件
                                                debugLog('AIOps诊断完成');
                                                const report = sseMessage.response || sseMessage.diagnosis?.report || '';
                                                if (report) {
                                                    fullResponse += `\n\n${report}`;
                                                }
                                                this.updateAIOpsMessage(loadingMessageElement, fullResponse, executedSteps);
                                                if (sseMessage.skill_eligible) {
                                                    this.addSkillPrecipitateButton(loadingMessageElement, sseMessage.session_id);
                                                }
                                                return true;
                                            } else if (sseMessage.type === 'done') {
                                                debugLog('AIOps流完成，最终内容长度:', fullResponse.length);
                                                this.updateAIOpsMessage(loadingMessageElement, fullResponse, executedSteps);
                                                return true;
                                            } else if (sseMessage.type === 'error') {
                                                throw new AIOpsError(sseMessage.data || sseMessage.message || '智能运维分析失败');
                                            }
                                        } catch (e) {
                                            if (e instanceof AIOpsError) throw e;
                                            debugLog('[AIOps] 单个JSON解析失败:', jsonStr);
                                        }
                                    }
                                    if (loadingMessageElement) {
                                        this.updateAIOpsStreamContent(loadingMessageElement, fullResponse);
                                    }
                                    return false;
                                }
                                return null;
                            };
                            
                            const result = processJsonMessages(rawData);
                            if (result === true) {
                                return; // 流结束
                            } else if (result === null) {
                                // 没有匹配到多个JSON，尝试单个JSON解析
                                try {
                                    const sseMessage = JSON.parse(rawData);
                                    if (sseMessage && sseMessage.type) {
                                        if (sseMessage.type === 'content') {
                                            fullResponse += sseMessage.data || '';
                                            if (loadingMessageElement) {
                                                this.updateAIOpsStreamContent(loadingMessageElement, fullResponse);
                                            }
                                        } else if (sseMessage.type === 'plan') {
                                            // 记录计划步骤
                                            planSteps = (sseMessage.plan || []).map((step, i) => ({
                                                index: i + 1,
                                                text: step,
                                                status: 'pending'
                                            }));
                                            const planText = `\n\n## 📋 执行计划\n${sseMessage.message}\n\n`;
                                            fullResponse += planText;
                                            if (loadingMessageElement) {
                                                this.updateAIOpsStreamContent(loadingMessageElement, fullResponse);
                                            }
                                        } else if (sseMessage.type === 'step_complete') {
                                            // 记录已完成的步骤
                                            if (planSteps.length > 0) {
                                                const idx = executedSteps.length;
                                                if (idx < planSteps.length) {
                                                    planSteps[idx].status = 'done';
                                                    planSteps[idx].result = sseMessage.result_preview || '';
                                                }
                                            }
                                            executedSteps.push({
                                                step: sseMessage.current_step || sseMessage.message,
                                                result: sseMessage.result_preview || ''
                                            });
                                            const stepText = `\n✅ ${sseMessage.message}\n`;
                                            fullResponse += stepText;
                                            if (loadingMessageElement) {
                                                this.updateAIOpsStreamContent(loadingMessageElement, fullResponse);
                                            }
                                        } else if (sseMessage.type === 'status') {
                                            // 处理状态更新事件
                                            const statusText = `\n⏳ ${sseMessage.message}\n`;
                                            fullResponse += statusText;
                                            if (loadingMessageElement) {
                                                this.updateAIOpsStreamContent(loadingMessageElement, fullResponse);
                                            }
                                        } else if (sseMessage.type === 'report') {
                                            // 处理最终报告事件 - 这是关键！
                                            debugLog('AIOps最终报告生成，流式输出中...');
                                            const reportText = `\n\n## 🎯 诊断报告\n\n${sseMessage.report || ''}\n`;
                                            fullResponse += reportText;
                                            if (loadingMessageElement) {
                                                this.updateAIOpsStreamContent(loadingMessageElement, fullResponse);
                                            }
                                        } else if (sseMessage.type === 'complete') {
                                            // 处理完成事件
                                            debugLog('AIOps诊断完成，最终内容长度:', fullResponse.length);
                                            const report = sseMessage.response || sseMessage.diagnosis?.report || '';
                                            if (report) {
                                                fullResponse += `\n\n${report}`;
                                            }
                                            // 使用最终的完整内容更新消息
                                            this.updateAIOpsMessage(loadingMessageElement, fullResponse, executedSteps);
                                            if (sseMessage.skill_eligible) {
                                                this.addSkillPrecipitateButton(loadingMessageElement, sseMessage.session_id);
                                            }
                                            return;
                                        } else if (sseMessage.type === 'done') {
                                            debugLog('AIOps流完成，最终内容长度:', fullResponse.length);
                                            this.updateAIOpsMessage(loadingMessageElement, fullResponse, executedSteps);
                                            return;
                                        } else if (sseMessage.type === 'error') {
                                            throw new AIOpsError(sseMessage.data || sseMessage.message || '智能运维分析失败');
                                        }
                                    } else {
                                        fullResponse += rawData;
                                        if (loadingMessageElement) {
                                            this.updateAIOpsStreamContent(loadingMessageElement, fullResponse);
                                        }
                                    }
                                } catch (e) {
                                    if (e instanceof AIOpsError) throw e;
                                    // 非 JSON 格式，直接追加原始数据
                                    fullResponse += rawData;
                                    if (loadingMessageElement) {
                                        this.updateAIOpsStreamContent(loadingMessageElement, fullResponse);
                                    }
                                }
                            }
                        }
                    }
                }
            } finally {
                reader.releaseLock();
            }
        } catch (error) {
            // Re-throw for triggerAIOps to handle
            throw error;
        }
    }

    // AIOps SSE JSON 解析异常检测辅助
    _isAIOpsError(msg) {
        return msg && typeof msg === 'object' && msg.type === 'error';
    }

    // 更新智能运维流式内容（实时显示）
    updateAIOpsStreamContent(messageElement, content) {
        if (!messageElement) return;
        
        // 添加 aiops-message 类
        messageElement.classList.add('aiops-message');
        
        const messageContentWrapper = messageElement.querySelector('.message-content-wrapper');
        if (messageContentWrapper) {
            let messageContent = messageContentWrapper.querySelector('.message-content');
            if (!messageContent) {
                messageContent = document.createElement('div');
                messageContent.className = 'message-content';
                messageContentWrapper.appendChild(messageContent);
            }
            // 流式显示时使用纯文本
            messageContent.textContent = content;
            this.scrollToBottom();
        }
    }

    // 更新智能运维消息（带折叠详情）
    updateAIOpsMessage(messageElement, response, details) {
        console.log('updateAIOpsMessage 被调用');
        console.log('messageElement:', messageElement);
        console.log('response:', response);
        console.log('response length:', response ? response.length : 0);
        console.log('details:', details);
        
        if (!messageElement) {
            // 如果没有传入消息元素，则创建新消息
            console.log('messageElement 为空，创建新消息');
            return this.addAIOpsMessage(response, details);
        }

        // 添加aiops-message类
        messageElement.classList.add('aiops-message');

        // 获取消息内容包装器
        const messageContentWrapper = messageElement.querySelector('.message-content-wrapper');
        if (!messageContentWrapper) {
            console.error('未找到 message-content-wrapper');
            return;
        }

        // 清空现有内容（保留消息内容容器）
        const messageContent = messageContentWrapper.querySelector('.message-content');
        if (!messageContent) {
            console.error('未找到 message-content');
            return;
        }

        // 移除加载动画相关的类和内容
        messageContent.classList.remove('loading-message-content');
        messageContent.textContent = '';
        
        // 移除加载图标（如果存在）
        const loadingIcon = messageContent.querySelector('.loading-spinner-icon');
        if (loadingIcon) {
            loadingIcon.remove();
        }

        // 详情部分（可折叠）- 先显示
        if (details && details.length > 0) {
            // 检查是否已存在详情容器
            let detailsContainer = messageElement.querySelector('.aiops-details');
            if (!detailsContainer) {
                detailsContainer = document.createElement('div');
                detailsContainer.className = 'aiops-details';
                messageContentWrapper.insertBefore(detailsContainer, messageContent);
            } else {
                // 清空现有详情
                detailsContainer.innerHTML = '';
            }

            const detailsToggle = document.createElement('div');
            detailsToggle.className = 'details-toggle';
            detailsToggle.innerHTML = `
                <svg class="toggle-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M9 18L15 12L9 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                <span>查看详细步骤 (${details.length}条)</span>
            `;

            const detailsContent = document.createElement('div');
            detailsContent.className = 'details-content';
            
            details.forEach((detail, index) => {
                const detailItem = document.createElement('div');
                detailItem.className = 'detail-item';
                if (typeof detail === 'object' && detail.step) {
                    const stepText = detail.step || '';
                    const resultText = detail.result || '';
                    detailItem.innerHTML = `
                        <div class="detail-step-header">
                            <span class="detail-step-icon">✅</span>
                            <strong>${this.escapeHtml(stepText)}</strong>
                        </div>
                        ${resultText ? `<div class="detail-step-result">${this.escapeHtml(resultText.substring(0, 200))}${resultText.length > 200 ? '...' : ''}</div>` : ''}
                    `;
                } else {
                    detailItem.innerHTML = `<strong>步骤 ${index + 1}:</strong> ${this.escapeHtml(String(detail))}`;
                }
                detailsContent.appendChild(detailItem);
            });

            // 点击切换折叠状态
            detailsToggle.addEventListener('click', () => {
                detailsContent.classList.toggle('expanded');
                detailsToggle.classList.toggle('expanded');
            });

            detailsContainer.appendChild(detailsToggle);
            detailsContainer.appendChild(detailsContent);
        }

        // 更新主要响应内容（使用Markdown渲染）
        console.log('开始渲染 Markdown');
        const renderedHtml = this.renderMarkdown(response);
        console.log('Markdown 渲染完成，HTML 长度:', renderedHtml ? renderedHtml.length : 0);
        messageContent.innerHTML = renderedHtml;
        console.log('innerHTML 已设置');
        // 高亮代码块
        this.highlightCodeBlocks(messageContent);
        // 添加代码复制按钮
        this.addCopyButtons(messageContent);
        console.log('代码块高亮完成');
        
        // 保存到历史记录
        this.currentChatHistory.push({
            type: 'assistant',
            content: response,
            timestamp: new Date().toISOString()
        });
        
        this.scrollToBottom();
        return messageElement;
    }

    // 添加智能运维消息（带折叠详情）- 保留用于兼容性
    addAIOpsMessage(response, details) {
        const messageDiv = document.createElement('div');
        messageDiv.className = 'message assistant aiops-message';

        // 添加头像图标
        const messageAvatar = document.createElement('div');
        messageAvatar.className = 'message-avatar';
        messageAvatar.innerHTML = `
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" fill="white"/>
            </svg>
        `;
        messageDiv.appendChild(messageAvatar);

        // 创建消息内容包装器
        const messageContentWrapper = document.createElement('div');
        messageContentWrapper.className = 'message-content-wrapper';

        // 详情部分（可折叠）- 先显示
        if (details && details.length > 0) {
            const detailsContainer = document.createElement('div');
            detailsContainer.className = 'aiops-details';

            const detailsToggle = document.createElement('div');
            detailsToggle.className = 'details-toggle';
            detailsToggle.innerHTML = `
                <svg class="toggle-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M9 18L15 12L9 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                <span>查看详细步骤 (${details.length}条)</span>
            `;

            const detailsContent = document.createElement('div');
            detailsContent.className = 'details-content';
            
            details.forEach((detail, index) => {
                const detailItem = document.createElement('div');
                detailItem.className = 'detail-item';
                if (typeof detail === 'object' && detail.step) {
                    const stepText = detail.step || '';
                    const resultText = detail.result || '';
                    detailItem.innerHTML = `
                        <div class="detail-step-header">
                            <span class="detail-step-icon">✅</span>
                            <strong>${this.escapeHtml(stepText)}</strong>
                        </div>
                        ${resultText ? `<div class="detail-step-result">${this.escapeHtml(resultText.substring(0, 200))}${resultText.length > 200 ? '...' : ''}</div>` : ''}
                    `;
                } else {
                    detailItem.innerHTML = `<strong>步骤 ${index + 1}:</strong> ${this.escapeHtml(String(detail))}`;
                }
                detailsContent.appendChild(detailItem);
            });

            // 点击切换折叠状态
            detailsToggle.addEventListener('click', () => {
                detailsContent.classList.toggle('expanded');
                detailsToggle.classList.toggle('expanded');
            });

            detailsContainer.appendChild(detailsToggle);
            detailsContainer.appendChild(detailsContent);
            messageContentWrapper.appendChild(detailsContainer);
        }

        // 主要响应内容 - 后显示（使用Markdown渲染）
        const messageContent = document.createElement('div');
        messageContent.className = 'message-content';
        messageContent.innerHTML = this.renderMarkdown(response);
        // 高亮代码块
        this.highlightCodeBlocks(messageContent);
        // 添加代码复制按钮
        this.addCopyButtons(messageContent);
        messageContentWrapper.appendChild(messageContent);
        messageDiv.appendChild(messageContentWrapper);
        
        if (this.chatMessages) {
            this.chatMessages.appendChild(messageDiv);
            this.scrollToBottom();
        }

        return messageDiv;
    }

    // HTML转义
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // ========== 页面切换 ==========

    switchPage(page) {
        this.currentPage = page;

        // Update nav tab active state
        if (this.navTabChat) {
            this.navTabChat.classList.toggle('active', page === 'chat');
        }
        if (this.navTabKnowledge) {
            this.navTabKnowledge.classList.toggle('active', page === 'knowledge');
        }
        if (this.navTabSkills) {
            this.navTabSkills.classList.toggle('active', page === 'skills');
        }

        // Toggle visibility
        const chatContainer = this.chatContainer;
        const knowledgeContainer = this.knowledgeContainer;
        const skillsContainer = this.skillsContainer;
        const aiOpsBtn = document.getElementById('aiOpsSidebarBtn');

        // Hide all
        if (chatContainer) chatContainer.style.display = 'none';
        if (knowledgeContainer) knowledgeContainer.style.display = 'none';
        if (skillsContainer) skillsContainer.style.display = 'none';
        if (aiOpsBtn) aiOpsBtn.style.display = 'none';
        if (this.newChatBtn) this.newChatBtn.style.display = 'none';
        const historySection = document.querySelector('.chat-history-section');
        if (historySection) historySection.style.display = 'none';

        if (page === 'chat') {
            if (chatContainer) chatContainer.style.display = '';
            if (aiOpsBtn) aiOpsBtn.style.display = '';
            if (this.newChatBtn) this.newChatBtn.style.display = '';
            if (historySection) historySection.style.display = '';
        } else if (page === 'knowledge') {
            if (knowledgeContainer) knowledgeContainer.style.display = 'flex';
            this.loadKnowledgeFiles();
        } else if (page === 'skills') {
            if (skillsContainer) skillsContainer.style.display = 'flex';
            this.loadSkills();
        }
    }

    // 移动端侧边栏切换
    toggleSidebar() {
        if (!this.sidebar) return;
        const isOpen = this.sidebar.classList.toggle('open');
        if (this.sidebarOverlay) {
            this.sidebarOverlay.classList.toggle('active', isOpen);
        }
    }

    closeSidebar() {
        if (this.sidebar) this.sidebar.classList.remove('open');
        if (this.sidebarOverlay) this.sidebarOverlay.classList.remove('active');
    }

    // ========== 会话同步 ==========

    async syncSessionsWithBackend() {
        try {
            const sessions = this.chatHistories.map(h => ({
                id: h.id,
                title: h.title || '新对话',
                message_count: h.messages ? h.messages.length : 0,
                updated_at: h.updatedAt || new Date().toISOString(),
            }));

            const response = await fetch(`${this.apiBaseUrl}/sessions/sync`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessions }),
            });

            if (response.ok) {
                debugLog('会话同步成功');
            }
        } catch (e) {
            console.warn('会话同步失败（非致命）:', e);
        }
    }

    // ========== 知识库管理 ==========

    async loadKnowledgeFiles() {
        if (!this.knowledgeFileList) return;

        try {
            const response = await fetch(`${this.apiBaseUrl}/knowledge/files`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            const files = data.data?.files || [];
            this.renderKnowledgeFileList(files);
        } catch (e) {
            console.error('加载知识库文件列表失败:', e);
            this.knowledgeFileList.innerHTML = '<div class="knowledge-empty"><p>加载失败，请稍后重试</p></div>';
        }
    }

    renderKnowledgeFileList(files) {
        if (!this.knowledgeFileList) return;

        // Keep header, clear items
        const header = this.knowledgeFileList.querySelector('.knowledge-file-list-header');
        this.knowledgeFileList.innerHTML = '';
        if (header) this.knowledgeFileList.appendChild(header);

        if (files.length === 0) {
            const emptyDiv = document.createElement('div');
            emptyDiv.className = 'knowledge-empty';
            emptyDiv.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                    <polyline points="14 2 14 8 20 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
                <p>暂无已索引的文件</p>
                <span>上传文件开始构建知识库</span>
            `;
            this.knowledgeFileList.appendChild(emptyDiv);
            return;
        }

        files.forEach(file => {
            const item = document.createElement('div');
            item.className = 'knowledge-file-item';

            const iconClass = this.getFileIconClass(file.extension);
            const iconSvg = this.getFileIconSvg(file.extension);
            const formattedSize = this.formatFileSize(file.size);
            const formattedTime = file.modified_at ? new Date(file.modified_at).toLocaleDateString('zh-CN') : '-';

            item.innerHTML = `
                <div class="kf-col-name">
                    <span class="file-icon ${iconClass}">${iconSvg}</span>
                    <span class="file-name-text" title="${this.escapeHtml(file.filename)}">${this.escapeHtml(file.filename)}</span>
                </div>
                <span class="kf-col-type">${(file.extension || '').replace('.', '').toUpperCase()}</span>
                <span class="kf-col-size">${formattedSize}</span>
                <span class="kf-col-chunks">${file.chunk_count}</span>
                <span class="kf-col-time">${formattedTime}</span>
                <div class="kf-col-action">
                    <button class="kf-rename-btn" data-source="${this.escapeHtml(file.file_path)}" data-name="${this.escapeHtml(file.filename)}" title="重命名">
                        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                    </button>
                    <button class="kf-delete-btn" data-filename="${this.escapeHtml(file.filename)}" title="删除">
                        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <path d="M18 6L6 18M6 6L18 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                        </svg>
                    </button>
                </div>
            `;

            const renameBtn = item.querySelector('.kf-rename-btn');
            renameBtn.addEventListener('click', () => {
                const source = renameBtn.getAttribute('data-source');
                const name = renameBtn.getAttribute('data-name');
                this.renameKnowledgeSource(source, name);
            });

            const deleteBtn = item.querySelector('.kf-delete-btn');
            deleteBtn.addEventListener('click', () => this.deleteKnowledgeFile(file.filename));

            this.knowledgeFileList.appendChild(item);
        });
    }

    async submitKnowledgeUrl() {
        if (!this.knowledgeUrlInput) return;
        const url = this.knowledgeUrlInput.value.trim();
        if (!url) {
            this.showNotification('请输入网页URL', 'error');
            return;
        }
        if (!url.startsWith('http://') && !url.startsWith('https://')) {
            this.showNotification('URL 必须以 http:// 或 https:// 开头', 'error');
            return;
        }

        const title = this.knowledgeUrlTitle ? this.knowledgeUrlTitle.value.trim() : '';

        if (this.knowledgeUrlSubmit) {
            this.knowledgeUrlSubmit.disabled = true;
            this.knowledgeUrlSubmit.textContent = '抓取中...';
        }

        try {
            const body = { url };
            if (title) body.title = title;

            const response = await fetch(`${this.apiBaseUrl}/knowledge/url`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });

            const data = await response.json();
            if (!response.ok) {
                throw new Error(data.detail || `HTTP ${response.status}`);
            }

            if (data.code === 200) {
                this.showNotification(`网页已索引: ${data.data.title}，共 ${data.data.chunk_count} 个分块`, 'success');
                this.knowledgeUrlInput.value = '';
                if (this.knowledgeUrlTitle) this.knowledgeUrlTitle.value = '';
                this.loadKnowledgeFiles();
            } else {
                throw new Error(data.message || '索引失败');
            }
        } catch (e) {
            console.error('URL 索引失败:', e);
            this.showNotification('抓取失败: ' + e.message, 'error');
        } finally {
            if (this.knowledgeUrlSubmit) {
                this.knowledgeUrlSubmit.disabled = false;
                this.knowledgeUrlSubmit.textContent = '抓取并索引';
            }
        }
    }

    async renameKnowledgeSource(oldSource, currentName) {
        const newName = prompt('请输入新名称:', currentName);
        if (!newName || newName.trim() === '' || newName.trim() === currentName) return;

        try {
            const response = await fetch(`${this.apiBaseUrl}/knowledge/rename`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ old_source: oldSource, new_name: newName.trim() }),
            });

            const data = await response.json();
            if (!response.ok) {
                throw new Error(data.detail || `HTTP ${response.status}`);
            }

            if (data.code === 200) {
                this.showNotification(`已重命名: ${currentName} -> ${newName.trim()}`, 'success');
                this.loadKnowledgeFiles();
            } else {
                throw new Error(data.message || '重命名失败');
            }
        } catch (e) {
            console.error('重命名失败:', e);
            this.showNotification('重命名失败: ' + e.message, 'error');
        }
    }

    getFileIconClass(ext) {
        if (!ext) return 'file-icon-default';
        const e = ext.toLowerCase();
        if (e === '.txt' || e === '.md' || e === '.markdown') return 'file-icon-txt';
        if (e === '.pdf') return 'file-icon-pdf';
        if (e === '.docx') return 'file-icon-docx';
        if (['.png', '.jpg', '.jpeg', '.bmp', '.gif'].includes(e)) return 'file-icon-image';
        return 'file-icon-default';
    }

    getFileIconSvg(ext) {
        const e = (ext || '').toLowerCase();
        if (e === '.pdf') {
            return '<svg viewBox="0 0 24 24" fill="none" width="20" height="20"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" stroke="currentColor" stroke-width="1.5"/><polyline points="14 2 14 8 20 8" stroke="currentColor" stroke-width="1.5"/><text x="8" y="17" font-size="7" fill="currentColor" font-weight="bold">PDF</text></svg>';
        }
        if (e === '.docx') {
            return '<svg viewBox="0 0 24 24" fill="none" width="20" height="20"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" stroke="currentColor" stroke-width="1.5"/><polyline points="14 2 14 8 20 8" stroke="currentColor" stroke-width="1.5"/></svg>';
        }
        if (['.png', '.jpg', '.jpeg', '.bmp', '.gif'].includes(e)) {
            return '<svg viewBox="0 0 24 24" fill="none" width="20" height="20"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" stroke="currentColor" stroke-width="1.5"/><circle cx="8.5" cy="8.5" r="1.5" stroke="currentColor" stroke-width="1.5"/><polyline points="21 15 16 10 5 21" stroke="currentColor" stroke-width="1.5"/></svg>';
        }
        return '<svg viewBox="0 0 24 24" fill="none" width="20" height="20"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" stroke="currentColor" stroke-width="1.5"/><polyline points="14 2 14 8 20 8" stroke="currentColor" stroke-width="1.5"/><line x1="16" y1="13" x2="8" y2="13" stroke="currentColor" stroke-width="1.5"/><line x1="16" y1="17" x2="8" y2="17" stroke="currentColor" stroke-width="1.5"/></svg>';
    }

    async deleteKnowledgeFile(filename) {
        if (!(await this.showConfirm(`确定要删除文件 "${filename}" 及其所有向量数据吗？`, true))) return;

        try {
            const response = await fetch(`${this.apiBaseUrl}/knowledge/files/${encodeURIComponent(filename)}`, {
                method: 'DELETE',
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            if (data.code === 200) {
                this.showNotification(`已删除: ${filename}`, 'success');
                this.loadKnowledgeFiles();
            } else {
                throw new Error(data.message || '删除失败');
            }
        } catch (e) {
            console.error('删除知识库文件失败:', e);
            this.showNotification('删除失败: ' + e.message, 'error');
        }
    }

    handleKnowledgeFileUpload(event) {
        const file = event.target.files[0];
        if (file) {
            this.uploadKnowledgeFile(file);
        }
    }

    async uploadKnowledgeFile(file) {
        // Validate
        const fileName = file.name.toLowerCase();
        if (!CONFIG.ALLOWED_EXTENSIONS.some(ext => fileName.endsWith('.' + ext))) {
            this.showNotification('不支持的文件格式', 'error');
            return;
        }

        if (file.size > CONFIG.MAX_FILE_SIZE) {
            this.showNotification('文件大小不能超过 50MB', 'error');
            return;
        }

        // Show progress
        if (this.knowledgeUploadProgress) {
            this.knowledgeUploadProgress.style.display = 'flex';
            if (this.knowledgeProgressFill) this.knowledgeProgressFill.style.width = '0%';
            if (this.knowledgeProgressText) this.knowledgeProgressText.textContent = '上传中...';
        }

        try {
            const formData = new FormData();
            formData.append('file', file);

            // Simulate progress
            let progress = 0;
            const progressInterval = setInterval(() => {
                progress = Math.min(progress + 10, 90);
                if (this.knowledgeProgressFill) this.knowledgeProgressFill.style.width = progress + '%';
                if (this.knowledgeProgressText) this.knowledgeProgressText.textContent = progress + '%';
            }, 200);

            const response = await fetch(`${this.apiBaseUrl}/knowledge/upload`, {
                method: 'POST',
                body: formData,
            });

            clearInterval(progressInterval);

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            if (data.code === 200 && data.data?.indexed) {
                if (this.knowledgeProgressFill) this.knowledgeProgressFill.style.width = '100%';
                if (this.knowledgeProgressText) this.knowledgeProgressText.textContent = '100%';
                this.showNotification(`${file.name} 上传并索引成功`, 'success');
                setTimeout(() => {
                    this.loadKnowledgeFiles();
                    if (this.knowledgeUploadProgress) this.knowledgeUploadProgress.style.display = 'none';
                }, 500);
            } else {
                throw new Error(data.data?.index_error || data.message || '上传失败');
            }
        } catch (e) {
            console.error('知识库上传失败:', e);
            this.showNotification('上传失败: ' + e.message, 'error');
            if (this.knowledgeUploadProgress) this.knowledgeUploadProgress.style.display = 'none';
        }

        // Clear file input
        if (this.knowledgeFileInput) this.knowledgeFileInput.value = '';
    }

    // ========== 技能管理 ==========

    async loadSkills() {
        if (!this.skillsGrid) return;

        try {
            const category = this.skillCategoryFilter?.value || '';
            const query = category ? `?category=${encodeURIComponent(category)}` : '';
            const response = await fetch(`${this.apiBaseUrl}/skills${query}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            const skills = data.data?.skills || [];
            this.renderSkillCards(skills);
        } catch (e) {
            console.error('加载技能列表失败:', e);
            this.skillsGrid.innerHTML = '<div class="skills-empty"><p>加载失败，请稍后重试</p></div>';
        }
    }

    renderSkillCards(skills) {
        if (!this.skillsGrid) return;

        if (!skills || skills.length === 0) {
            this.skillsGrid.innerHTML = `
                <div class="skills-empty">
                    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M9.5 14.5L12 10l2.5 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                        <path d="M12 2L2 7l10 5 10-5-10-5z" stroke="currentColor" stroke-width="1.5"/>
                    </svg>
                    <p>暂无技能</p>
                    <span>可以通过"从GitHub搜索"或"手动创建"添加技能</span>
                </div>`;
            return;
        }

        const categoryLabels = {
            troubleshooting: '故障排查', monitoring: '监控', deployment: '部署',
            networking: '网络', security: '安全', database: '数据库', general: '通用'
        };
        const sourceLabels = {
            precipitated: 'AI沉淀', searched: 'GitHub', manual: '手动创建'
        };

        this.skillsGrid.innerHTML = skills.map(s => `
            <div class="skill-card" data-skill-id="${this.escapeHtml(s.id)}">
                <div class="skill-card-header">
                    <span class="skill-card-name">${this.escapeHtml(s.name)}</span>
                    <label class="skill-card-toggle" onclick="event.stopPropagation();">
                        <input type="checkbox" ${s.enabled ? 'checked' : ''}
                            onchange="window._app.toggleSkill('${this.escapeHtml(s.id)}', this.checked)">
                        <span class="skill-toggle-slider"></span>
                    </label>
                </div>
                <div class="skill-card-description">${this.escapeHtml(s.description || '暂无描述')}</div>
                <div class="skill-card-badges">
                    <span class="skill-badge skill-badge-category">${categoryLabels[s.category] || s.category}</span>
                    <span class="skill-badge skill-badge-source-${s.source_type}">${sourceLabels[s.source_type] || s.source_type}</span>
                    ${(s.tags || []).map(t => `<span class="skill-badge" style="background:#f1f3f4;color:#5f6368;">${this.escapeHtml(t)}</span>`).join('')}
                </div>
                <div class="skill-card-footer">
                    <div class="skill-card-stats">
                        <span class="skill-card-stat">
                            <svg viewBox="0 0 24 24" fill="none" width="14" height="14"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2"/><path d="M12 6v6l4 2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
                            ${s.usage_count || 0}次
                        </span>
                        <span class="skill-card-stat">
                            <svg viewBox="0 0 24 24" fill="none" width="14" height="14"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M22 4L12 14.01l-3-3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                            ${Math.round(s.success_rate * 100)}%
                        </span>
                    </div>
                    <div class="skill-card-actions">
                        <button class="skill-action-btn" title="查看详情" onclick="window._app.openSkillDetail('${this.escapeHtml(s.id)}')">
                            <svg viewBox="0 0 24 24" fill="none" width="16" height="16"><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="5" r="1.5" fill="currentColor"/><circle cx="12" cy="19" r="1.5" fill="currentColor"/></svg>
                        </button>
                        <button class="skill-action-btn delete" title="删除" onclick="event.stopPropagation(); window._app.deleteSkill('${this.escapeHtml(s.id)}')">
                            <svg viewBox="0 0 24 24" fill="none" width="16" height="16"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                        </button>
                    </div>
                </div>
            </div>
        `).join('');

        // Click handler for detail view
        this.skillsGrid.querySelectorAll('.skill-card').forEach(card => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('.skill-card-toggle') || e.target.closest('.skill-action-btn')) return;
                const skillId = card.dataset.skillId;
                this.openSkillDetail(skillId);
            });
        });
    }

    searchSkills() {
        const query = this.skillSearchInput?.value.trim();
        if (!query) {
            this.loadSkills();
            return;
        }

        fetch(`${this.apiBaseUrl}/skills/search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, top_k: 10 }),
        })
        .then(r => r.json())
        .then(data => {
            const skills = data.data?.skills || [];
            this.renderSkillCards(skills);
        })
        .catch(e => {
            console.error('技能搜索失败:', e);
            this.showNotification('搜索失败: ' + e.message, 'error');
        });
    }

    // GitHub 搜索弹窗
    openGithubSearchModal() {
        if (this.githubSearchModal) {
            this.githubSearchModal.style.display = 'flex';
            if (this.githubSearchInput) this.githubSearchInput.value = '';
            if (this.githubSearchResults) this.githubSearchResults.innerHTML = '';
        }
    }

    closeGithubSearchModal() {
        if (this.githubSearchModal) this.githubSearchModal.style.display = 'none';
    }

    async searchGithubSkills() {
        const query = this.githubSearchInput?.value.trim();
        if (!query) {
            this.showNotification('请输入搜索关键词', 'warning');
            return;
        }

        if (this.githubSearchResults) {
            this.githubSearchResults.innerHTML = '<p style="text-align:center;color:#5f6368;padding:20px;">搜索中...</p>';
        }

        try {
            const response = await fetch(`${this.apiBaseUrl}/skills/search-github`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query, top_k: 10 }),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            const repos = data.data?.repos || [];
            this.renderGithubSearchResults(repos);
        } catch (e) {
            console.error('GitHub搜索失败:', e);
            if (this.githubSearchResults) {
                this.githubSearchResults.innerHTML = '<p style="text-align:center;color:#ea4335;padding:20px;">搜索失败</p>';
            }
        }
    }

    renderGithubSearchResults(repos) {
        if (!this.githubSearchResults) return;

        if (!repos.length) {
            this.githubSearchResults.innerHTML = '<p style="text-align:center;color:#9aa0a6;padding:20px;">未找到相关 MCP Server</p>';
            return;
        }

        this.githubSearchResults.innerHTML = repos.map(r => `
            <div class="github-repo-item">
                <div class="github-repo-name">
                    <a href="${this.escapeHtml(r.html_url)}" target="_blank" rel="noopener">${this.escapeHtml(r.full_name)}</a>
                </div>
                <div class="github-repo-desc">${this.escapeHtml(r.description || '暂无描述')}</div>
                <div class="github-repo-meta">
                    <span class="github-repo-stars">
                        <svg viewBox="0 0 24 24" fill="none" width="14" height="14"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 22 12 18.56 5.82 22 7 14.14l-5-4.87 6.91-1.01L12 2z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
                        ${r.stargazers_count}
                    </span>
                    <span>${this.escapeHtml(r.language || 'N/A')}</span>
                    <span>${r.updated_at ? new Date(r.updated_at).toLocaleDateString() : ''}</span>
                </div>
                <button class="github-repo-install-btn" onclick="window._app.installGithubSkill(${encodeURIComponent(JSON.stringify(r))})">安装技能</button>
            </div>
        `).join('');
    }

    async installGithubSkill(repo) {
        // repo may arrive as a URL-encoded JSON string from inline onclick
        if (typeof repo === 'string') {
            try { repo = JSON.parse(decodeURIComponent(repo)); } catch (e) {}
        }
        try {
            const response = await fetch(`${this.apiBaseUrl}/skills/install-github`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(repo),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            if (data.code === 200) {
                this.showNotification(`技能 "${data.data.name}" 安装成功`, 'success');
                this.closeGithubSearchModal();
                this.loadSkills();
            } else {
                throw new Error(data.message || '安装失败');
            }
        } catch (e) {
            console.error('安装技能失败:', e);
            this.showNotification('安装失败: ' + e.message, 'error');
        }
    }

    // 手动创建技能弹窗
    openCreateSkillModal() {
        if (this.skillCreateModal) {
            this.skillCreateModal.style.display = 'flex';
            // Clear form
            const ids = ['skillFormName', 'skillFormDescription', 'skillFormPromptTemplate', 'skillFormToolChain', 'skillFormToolCode', 'skillFormTags'];
            ids.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });
            const cat = document.getElementById('skillFormCategory');
            if (cat) cat.value = 'general';
    }

    closeCreateSkillModal() {
        if (this.skillCreateModal) this.skillCreateModal.style.display = 'none';
    }

    async createSkill() {
        const name = document.getElementById('skillFormName')?.value.trim();
        if (!name) {
            this.showNotification('请输入技能名称', 'warning');
            return;
        }

        const payload = {
            name,
            description: document.getElementById('skillFormDescription')?.value.trim() || '',
            category: document.getElementById('skillFormCategory')?.value || 'general',
            prompt_template: document.getElementById('skillFormPromptTemplate')?.value.trim() || null,
            tool_chain_description: document.getElementById('skillFormToolChain')?.value.trim() || null,
            tool_code: document.getElementById('skillFormToolCode')?.value.trim() || null,
            tags: document.getElementById('skillFormTags')?.value.trim()
                ? document.getElementById('skillFormTags').value.split(',').map(t => t.trim()).filter(Boolean)
                : [],
        };

        try {
            const response = await fetch(`${this.apiBaseUrl}/skills`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            if (data.code === 200) {
                this.showNotification(`技能 "${data.data.name}" 创建成功`, 'success');
                this.closeCreateSkillModal();
                this.loadSkills();
            } else {
                throw new Error(data.message || '创建失败');
            }
        } catch (e) {
            console.error('创建技能失败:', e);
            this.showNotification('创建失败: ' + e.message, 'error');
        }
    }

    // 技能详情弹窗
    async openSkillDetail(skillId) {
        try {
            const response = await fetch(`${this.apiBaseUrl}/skills/${encodeURIComponent(skillId)}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            const skill = data.data;
            if (!skill) throw new Error('技能不存在');

            const categoryLabels = {
                troubleshooting: '故障排查', monitoring: '监控', deployment: '部署',
                networking: '网络', security: '安全', database: '数据库', general: '通用'
            };
            const sourceLabels = {
                precipitated: 'AI沉淀', searched: 'GitHub', manual: '手动创建'
            };

            if (document.getElementById('skillDetailName')) {
                document.getElementById('skillDetailName').textContent = skill.name;
            }

            if (this.skillDetailBody || document.getElementById('skillDetailBody')) {
                const body = this.skillDetailBody || document.getElementById('skillDetailBody');
                body.innerHTML = `
                    <div class="skill-detail-section">
                        <h4>描述</h4>
                        <p>${this.escapeHtml(skill.description || '暂无描述')}</p>
                    </div>
                    <div class="skill-detail-section">
                        <h4>分类 / 来源</h4>
                        <div class="skill-card-badges">
                            <span class="skill-badge skill-badge-category">${categoryLabels[skill.category] || skill.category}</span>
                            <span class="skill-badge skill-badge-source-${skill.source_type}">${sourceLabels[skill.source_type] || skill.source_type}</span>
                        </div>
                    </div>
                    ${skill.prompt_template ? `
                    <div class="skill-detail-section">
                        <h4>提示模板</h4>
                        <pre>${this.escapeHtml(skill.prompt_template)}</pre>
                    </div>` : ''}
                    ${skill.tool_chain_description ? `
                    <div class="skill-detail-section">
                        <h4>工具链</h4>
                        <p>${this.escapeHtml(skill.tool_chain_description)}</p>
                    </div>` : ''}
                    ${skill.tags && skill.tags.length > 0 ? `
                    <div class="skill-detail-section">
                        <h4>标签</h4>
                        <div class="skill-detail-tags">
                            ${skill.tags.map(t => `<span class="skill-detail-tag">${this.escapeHtml(t)}</span>`).join('')}
                        </div>
                    </div>` : ''}
                    <div class="skill-detail-section">
                        <h4>统计</h4>
                        <p>使用次数: ${skill.usage_count || 0} / 成功率: ${Math.round(skill.success_rate * 100)}%</p>
                    </div>
                    <button class="skill-precipitate-btn" onclick="window._app.deleteSkill('${this.escapeHtml(skill.id)}'); window._app.closeSkillDetailModal();">删除此技能</button>
                `;
            }

            if (this.skillDetailModal) this.skillDetailModal.style.display = 'flex';
        } catch (e) {
            console.error('获取技能详情失败:', e);
            this.showNotification('获取详情失败: ' + e.message, 'error');
        }
    }

    closeSkillDetailModal() {
        if (this.skillDetailModal) this.skillDetailModal.style.display = 'none';
    }

    async toggleSkill(skillId, enabled) {
        try {
            const response = await fetch(`${this.apiBaseUrl}/skills/${encodeURIComponent(skillId)}/toggle?enabled=${enabled}`, {
                method: 'PATCH',
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            this.showNotification(enabled ? '技能已启用' : '技能已禁用', 'success');
        } catch (e) {
            console.error('切换技能状态失败:', e);
            this.showNotification('操作失败: ' + e.message, 'error');
            this.loadSkills();
        }
    }

    async deleteSkill(skillId) {
        if (!(await this.showConfirm('确定要删除此技能吗？此操作不可恢复。', true))) return;

        try {
            const response = await fetch(`${this.apiBaseUrl}/skills/${encodeURIComponent(skillId)}`, {
                method: 'DELETE',
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            this.showNotification('技能已删除', 'success');
            this.loadSkills();
        } catch (e) {
            console.error('删除技能失败:', e);
            this.showNotification('删除失败: ' + e.message, 'error');
        }
    }

    async precipitateSkill(sessionId) {
        try {
            this.showNotification('正在从会话中提取技能...', 'info');
            const response = await fetch(`${this.apiBaseUrl}/skills/precipitate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ session_id: sessionId }),
            });
            if (!response.ok) {
                const errData = await response.json().catch(() => ({}));
                throw new Error(errData.detail || `HTTP ${response.status}`);
            }

            const data = await response.json();
            if (data.code === 200) {
                this.showNotification(`技能 "${data.data.name}" 沉淀成功`, 'success');
                this.loadSkills();
            } else {
                throw new Error(data.message || '沉淀失败');
            }
        } catch (e) {
            console.error('技能沉淀失败:', e);
            this.showNotification('沉淀失败: ' + e.message, 'error');
        }
    }

    // ========== 工具调用可视化 ==========

    showToolCallIndicator(messageElement, toolName, status) {
        if (!messageElement) return;
        const container = messageElement.querySelector('.tool-calls-container');
        if (!container) return;

        // Check if indicator for this tool already exists
        let indicator = container.querySelector(`[data-tool="${this.escapeHtml(toolName)}"]`);
        if (!indicator) {
            indicator = document.createElement('div');
            indicator.className = 'tool-call-indicator';
            indicator.setAttribute('data-tool', toolName);
            indicator.innerHTML = `
                <span class="tool-call-icon">${status === 'done' ? '✅' : '🔧'}</span>
                <span class="tool-call-name">${this.escapeHtml(toolName)}</span>
                <span class="tool-call-status">${status === 'done' ? '完成' : '调用中...'}</span>
            `;
            container.appendChild(indicator);
        } else if (status === 'done') {
            indicator.querySelector('.tool-call-icon').textContent = '✅';
            indicator.querySelector('.tool-call-status').textContent = '完成';
            indicator.classList.add('done');
        }
    }

    attachToolCallIndicators(messageElement) {
        if (!messageElement) return;
        // Ensure the tool-calls-container exists
        const contentWrapper = messageElement.querySelector('.message-content-wrapper');
        if (!contentWrapper) return;
        let container = messageElement.querySelector('.tool-calls-container');
        if (!container) {
            container = document.createElement('div');
            container.className = 'tool-calls-container';
            contentWrapper.insertBefore(container, contentWrapper.firstChild);
        }
    }

    // ========== 代码块复制按钮 ==========

    addCopyButtons(container) {
        if (!container) return;
        container.querySelectorAll('pre').forEach(pre => {
            if (pre.querySelector('.code-copy-btn')) return;
            const btn = document.createElement('button');
            btn.className = 'code-copy-btn';
            btn.textContent = '复制';
            btn.addEventListener('click', () => {
                const code = pre.querySelector('code');
                const text = code ? code.textContent : pre.textContent;
                navigator.clipboard.writeText(text).then(() => {
                    btn.textContent = '已复制';
                    btn.classList.add('copied');
                    setTimeout(() => {
                        btn.textContent = '复制';
                        btn.classList.remove('copied');
                    }, 2000);
                }).catch(() => {
                    btn.textContent = '失败';
                    setTimeout(() => { btn.textContent = '复制'; }, CONFIG.COPY_BUTTON_RESTORE);
                });
            });
            pre.style.position = 'relative';
            pre.appendChild(btn);
        });
    }

    // 触发智能运维（点击智能运维按钮时直接调用）
    async triggerAIOps() {
        if (this.isStreaming) {
            this.showNotification('请等待当前操作完成', 'warning');
            return;
        }

        // 如果当前有对话内容，弹窗确认
        if (this.currentChatHistory.length > 0) {
            const confirmed = await this.showConfirm('当前对话将被保存到历史记录并清空，确定要开始智能诊断吗？');
            if (!confirmed) return;
        }

        // 新建对话
        this.newChat();
        
        // 添加"分析中..."的消息（带旋转动画）
        const loadingMessage = this.addLoadingMessage('分析中...');
        this.currentAIOpsMessage = loadingMessage; // 保存消息引用用于后续更新
        
        // 设置发送状态
        this.isStreaming = true;
        this.updateUI();

        try {
            await this.sendAIOpsRequest(loadingMessage);
        } catch (error) {
            if (error.name === 'AbortError') {
                debugLog('AIOps请求已被用户停止');
                return;
            }
            console.error('智能运维分析失败:', error);
            // 更新消息为错误信息
            if (loadingMessage) {
                const messageContent = loadingMessage.querySelector('.message-content');
                if (messageContent) {
                    messageContent.textContent = '抱歉，智能运维分析时出现错误：' + error.message;
                }
            }
        } finally {
            this.isStreaming = false;
            this.currentAIOpsMessage = null;
            this.updateUI();
        }
    }

    addSkillPrecipitateButton(messageElement, sessionId) {
        if (!messageElement || !sessionId) return;
        const contentEl = messageElement.querySelector('.message-content');
        if (!contentEl) return;

        const btnContainer = document.createElement('div');
        btnContainer.className = 'skill-precipitate-container';
        btnContainer.innerHTML = `
            <button class="skill-precipitate-btn" onclick="window._app.precipitateSkill('${this.escapeHtml(sessionId)}')">
                <svg viewBox="0 0 24 24" fill="none" width="16" height="16">
                    <path d="M12 5V19M5 12H19" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                </svg>
                沉淀为技能
            </button>
        `;
        contentEl.appendChild(btnContainer);
    }

    // 显示/隐藏加载遮罩层
    showLoadingOverlay(show) {
        if (this.loadingOverlay) {
            if (show) {
                this.loadingOverlay.style.display = 'flex';
                // 更新文字为智能运维
                const loadingText = this.loadingOverlay.querySelector('.loading-text');
                const loadingSubtext = this.loadingOverlay.querySelector('.loading-subtext');
                if (loadingText) loadingText.textContent = '智能运维分析中，请稍候...';
                if (loadingSubtext) loadingSubtext.textContent = '后端正在处理，请耐心等待';
                // 防止页面滚动
                document.body.style.overflow = 'hidden';
            } else {
                this.loadingOverlay.style.display = 'none';
                // 恢复页面滚动
                document.body.style.overflow = '';
            }
        }
    }

    // 显示/隐藏上传遮罩层
    showUploadOverlay(show, fileName = '') {
        if (this.loadingOverlay) {
            if (show) {
                this.loadingOverlay.style.display = 'flex';
                // 更新文字为上传中
                const loadingText = this.loadingOverlay.querySelector('.loading-text');
                const loadingSubtext = this.loadingOverlay.querySelector('.loading-subtext');
                if (loadingText) loadingText.textContent = '正在上传文件...';
                if (loadingSubtext) loadingSubtext.textContent = fileName ? `上传: ${fileName}` : '请稍候';
                // 防止页面滚动
                document.body.style.overflow = 'hidden';
            } else {
                this.loadingOverlay.style.display = 'none';
                // 恢复页面滚动
                document.body.style.overflow = '';
            }
        }
    }
}

// 添加CSS动画
const style = document.createElement('style');
style.textContent = `
    @keyframes slideIn {
        from {
            transform: translateX(100%);
            opacity: 0;
        }
        to {
            transform: translateX(0);
            opacity: 1;
        }
    }
    
    @keyframes slideOut {
        from {
            transform: translateX(0);
            opacity: 1;
        }
        to {
            transform: translateX(100%);
            opacity: 0;
        }
    }
`;
document.head.appendChild(style);

// 初始化应用
document.addEventListener('DOMContentLoaded', () => {
    new SuperBizAgentApp();
});

/**
 * Client half of dsh-plugin-chat: the mode switch beside the brand mark and
 * the chat-mode settings page.
 *
 * The switch is a two-state control seated in `conversation.header.leading`,
 * the global navigation seat that renders before the Session title and
 * without a Session, i.e. immediately to the right of the sidebar brand.
 *
 * Choosing "对话" asks the Host for the chat Workspace it provisions and opens
 * that Workspace's blank Session under the `chat` preset, so the user never
 * picks a directory. Choosing "写代码" returns to the most recent Workspace
 * that is not the chat one. Which capabilities a chat Session has is decided by
 * the preset composition on the Host, not here.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-chat',
  factory (require) {
    'use strict'
    const React = require('react')
    const h = React.createElement

    const INFO_ROUTE = '/dsh-plugin-chat/v1/info'
    const PROMPT_ROUTE = '/dsh-plugin-chat/v1/system-prompt'
    const MODE_KEY = 'dsh-plugin-chat:mode'
    const CHAT_PRESET = 'chat'
    const EMPTY_ITEMS = []
    /**
     * Sources this conversation's web tools returned, keyed by URL. Filled from the
     * session's own `tool/result` events, so a citation's hover card shows the real
     * search result rather than a re-fetch.
     * @type {Map<string, { title?: string, snippet?: string }>}
     */
    const sourceIndex = new Map()

    /** Hover state of one citation chip: its URL and viewport rect. */
    const citationHover = {
      value: undefined,
      listeners: new Set(),
      /**
       * @param {{ url: string, rect: { left: number, top: number } } | undefined} value - hovered chip.
       */
      publish (value) {
        this.value = value
        for (const listener of this.listeners) listener()
      },
      /**
       * @param {() => void} listener - re-render callback.
       * @returns {() => void} unsubscribe.
       */
      subscribe (listener) {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }

    /** Pending hide timer for a citation hover card. */
    let citationHideTimer = 0

    /** Give the pointer time to travel from the chip into the card. */
    function scheduleCitationHide () {
      if (citationHideTimer !== 0) clearTimeout(citationHideTimer)
      citationHideTimer = window.setTimeout(() => {
        citationHideTimer = 0
        citationHover.publish(undefined)
      }, 200)
    }

    /** Cancel a pending hide. */
    function cancelCitationHide () {
      if (citationHideTimer === 0) return
      clearTimeout(citationHideTimer)
      citationHideTimer = 0
    }

    /**
     * Index every web result carried by the session's tool events.
     * @param {{ entries?: readonly { event?: { type?: string, data?: { meta?: { sources?: readonly { url?: string, title?: string, snippet?: string }[] } } } }[] }} window - session event window.
     */
    /** Sources each turn searched, in result order: the fallback numbering source. */
    const turnSources = new Map()

    /** Turns in the order the stream reported them: only finished ones get a section. */
    const startedTurns = []
    /** Length of each answer on the previous pass, to tell settled text from streaming. */
    const answerLengths = new Map()
    
    const finishedTurns = new Set()

    function indexSources (window) {
      const entries = window?.entries ?? []
      let changed = false
      let ended = false
      for (const entry of entries) {
        const event = entry?.event
        if (event?.type === 'turn/start') {
          const started = Number(event.data?.turn)
          if (Number.isFinite(started) && !startedTurns.includes(started)) startedTurns.push(started)
          continue
        }
        if (event?.type === 'turn/end') {
          const finished = Number(event.data?.turn)
          if (Number.isFinite(finished)) {
            if (!startedTurns.includes(finished)) startedTurns.push(finished)
            if (!finishedTurns.has(finished)) ended = true
            finishedTurns.add(finished)
          }
          continue
        }
        if (event?.type !== 'tool/result') continue
        const sources = event.data?.meta?.sources
        if (!Array.isArray(sources)) continue
        const turn = Number(event.data?.turn)
        let list
        if (Number.isFinite(turn)) {
          list = turnSources.get(turn)
          if (list === undefined) {
            list = []
            turnSources.set(turn, list)
          }
        }
        for (const source of sources) {
          const titled = typeof source?.title === 'string' ? source.title : undefined
          if (list !== undefined && typeof source?.url === 'string' && !list.some(item => item.url === source.url)) {
            list.push({ url: source.url, title: titled })
          }
          const url = typeof source?.url === 'string' ? source.url : undefined
          if (url === undefined || sourceIndex.has(url)) continue
          sourceIndex.set(url, {
            title: typeof source.title === 'string' ? source.title : undefined,
            snippet: typeof source.snippet === 'string' ? source.snippet : undefined,
          })
          changed = true
        }
      }
      if (changed) citationHover.publish(citationHover.value)
      if (ended) {
        // A turn that just finished may have registered numbers after the last fetch;
        // expiring the throttle here is what makes a fresh answer list its sources
        // instead of keeping the pre-answer snapshot.
        ledgerCache.at = 0
      }
    }

    /**
     * @param {string} url - citation target.
     * @returns {{ site: string, title: string, snippet: string }} card content.
     */
    function describeSource (url, hint) {
      const known = sourceIndex.get(url)
      let site = url
      try {
        site = new URL(url).hostname.replace(/^www\./, '')
      } catch {
        site = url
      }
      // A fetched page has no search snippet; the answer's own source list usually
      // links the same URL under its page title, which is the next best label.
      let loose
      if (known?.title === undefined) {
        for (const anchor of document.querySelectorAll('a[href]')) {
          if (anchor.getAttribute('href') !== url) continue
          if (anchor.classList.contains('dpc-cite')) continue
          const text = (anchor.textContent || '').trim()
          if (text === '' || text === url || text.startsWith('http')) continue
          loose = text
          break
        }
      }
      return {
        site,
        title: known?.title ?? (typeof hint === 'string' && hint !== '' ? hint : undefined) ?? loose ?? url,
        snippet: known?.snippet ?? '',
      }
    }

    /** A citation marker: the link text a chat answer uses for a source. */
    const CITATION_TEXT = /^\[\d{1,3}\]$/
    /** Sprite id of the host's "add workspace" header button icon. */
    const ADD_WORKSPACE_ICON = 'dsw-icon-project-add-outline-regular'
    const EMPTY_IDS = []

    const zh = {
      modeGroup: '会话模式',
      chat: '对话',
      code: '写代码',
      chatHint: '对话模式：不选目录、不写代码，可以联网搜索',
      codeHint: '写代码模式：回到工作区里的编码会话',
      chatWorkspaceFailed: '对话工作区还没准备好，请稍后再试',
      openFailed: '切换失败',
      sidebarTitle: '对话',
      newChat: '新建对话',
      sectionTitle: '对话模式',
      sectionSubtitle: '聊天用的 system prompt。保存后，下一条消息就会按新提示词回答；已有会话不用重开。',
      promptLabel: '对话模式的 system prompt',
      promptHint: '和「对话模式」预设的人设叠加使用。留空无法保存；点「恢复默认」可以取回内置提示词。',
      save: '保存',
      saving: '保存中…',
      saved: '已保存',
      reset: '恢复默认',
      reload: '重新读取',
      charCount: '字',
      workspaceRow: '对话工作区',
      presetRow: 'Agent 预设',
      storageRow: '提示词存储',
      loadFailed: '读取失败',
      reasonEmpty: '提示词不能为空',
      reasonTooLong: '提示词太长',
      reasonStorage: '保存失败：写不进本机存储',
      reasonMissing: '请求缺少 system prompt',
      reasonBody: '请求格式不对',
      reasonMethod: '请求方式不对',
      unsupported: '保存失败，请改插件配置里的 systemPrompt。',
    }

    const en = {
      modeGroup: 'Conversation mode',
      chat: 'Chat',
      code: 'Code',
      chatHint: 'Chat mode: no directory to pick, no code, web search available',
      codeHint: 'Code mode: back to a coding session in a workspace',
      chatWorkspaceFailed: 'The chat workspace is not ready yet. Try again in a moment.',
      openFailed: 'Could not switch mode',
      sidebarTitle: 'Chat',
      newChat: 'New chat',
      sectionTitle: 'Chat mode',
      sectionSubtitle: 'The system prompt chat mode uses. A saved prompt applies from the next message on; open conversations keep working.',
      promptLabel: 'Chat mode system prompt',
      promptHint: 'Added on top of the Chat preset persona. Empty text cannot be saved; Restore default brings back the built-in prompt.',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved',
      reset: 'Restore default',
      reload: 'Reload',
      charCount: 'characters',
      workspaceRow: 'Chat workspace',
      presetRow: 'Agent preset',
      storageRow: 'Prompt storage',
      loadFailed: 'Could not load',
      reasonEmpty: 'The prompt cannot be empty',
      reasonTooLong: 'The prompt is too long',
      reasonStorage: 'Could not write the prompt to local storage',
      reasonMissing: 'The request carried no system prompt',
      reasonBody: 'Malformed request',
      reasonMethod: 'Wrong request method',
      unsupported: 'This version cannot save from here. Set systemPrompt in the plugin config instead.',
    }

    /** Chat bubble: a rounded outline with a tail. */
    const CHAT_GLYPH = [
      'M2.4 4.3c0-.78.63-1.4 1.4-1.4h8.4c.78 0 1.4.63 1.4 1.4v5.4c0 .78-.63 1.4-1.4 1.4H6.7L3.9 13.2v-2.4h-.1c-.78 0-1.4-.63-1.4-1.4z',
    ]
    /** Code brackets: `<`, `/`, `>`. */
    const CODE_GLYPH = [
      'M5.9 4.9 2.8 8l3.1 3.1',
      'M10.1 4.9 13.2 8l-3.1 3.1',
      'M9.2 3.7 6.8 12.3',
    ]

    const SWITCH_CSS = [
      '.dpc-mode{display:inline-flex;align-items:center;min-width:0;margin:0 10px 0 2px;-webkit-app-region:no-drag}',
      // No filled container: a fixed surface colour reads as a mismatched box on the
      // sidebar row, so only the active segment carries a surface.
      '.dpc-switch{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:999px;background:transparent;border:0.5px solid transparent;transition:border-color .12s ease}',
      '@media (hover:hover){.dpc-switch:hover{border-color:var(--dsw-alias-border-l3)}}',
      '.dpc-switch[data-error="true"]{border-color:var(--dsw-alias-state-error-primary)}',
      '.dpc-seg{display:inline-flex;align-items:center;justify-content:center;width:24px;height:20px;padding:0;border:0;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background .12s ease,color .12s ease}',
      '.dpc-seg:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.dpc-seg:disabled{opacity:.55;cursor:default}',
      '.dpc-seg[aria-pressed="true"]{background:var(--dsw-specific-sidebar-nav-item-active,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}',
      '@media (hover:hover){.dpc-seg:hover:not(:disabled):not([aria-pressed="true"]){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '.dpc-glyph{display:block;pointer-events:none}',
    ].join('')

    const SETTINGS_CSS = [
      '.dpc-page{display:flex;flex-direction:column;gap:16px;width:100%;max-width:860px;margin:0 auto;padding:4px 2px 28px;box-sizing:border-box;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.dpc-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}',
      '.dpc-head-main{min-width:0;flex:1 1 320px}',
      '.dpc-title{margin:0;font-size:18px;line-height:26px;font-weight:600}',
      '.dpc-sub{margin:4px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);max-width:64ch}',
      '.dpc-card{border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);padding:14px}',
      '.dpc-label{display:block;font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary)}',
      '.dpc-hint{margin:4px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);max-width:64ch}',
      '.dpc-textarea{display:block;width:100%;box-sizing:border-box;margin-top:10px;min-height:190px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:19px;resize:vertical}',
      '.dpc-textarea:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.dpc-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px}',
      '.dpc-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}',
      '.dpc-btn:disabled{opacity:.55;cursor:default}',
      '.dpc-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.dpc-btn[data-primary="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);font-weight:600}',
      '@media (hover:hover){.dpc-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '.dpc-count{margin-left:auto;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      '.dpc-status{font-size:12px;line-height:18px;color:var(--dsw-alias-state-success-primary)}',
      '.dpc-fail{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}',
      '.dpc-meta{display:flex;flex-direction:column;gap:6px}',
      '.dpc-meta-row{display:flex;align-items:baseline;gap:10px;min-width:0;font-size:12px;line-height:18px}',
      '.dpc-meta-key{flex:none;width:92px;color:var(--dsw-alias-label-tertiary)}',
      '.dpc-meta-value{min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}',
      '.dpc-meta-value[data-mono="true"]{font-family:var(--dsw-font-family-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11px}',
      '@media (pointer:coarse){.dpc-textarea{font-size:16px}.dpc-btn{height:36px}}',
    ].join('')

    /**
     * @param {unknown} error - thrown value.
     * @returns {string} a short message.
     */
    function messageOf (error) {
      if (error instanceof Error) return error.message
      return String(error)
    }

    /** @returns {'chat' | 'code'} the last chosen mode, defaulting to chat. */
    function readMode () {
      try {
        return window.localStorage.getItem(MODE_KEY) === 'code' ? 'code' : 'chat'
      } catch {
        return 'chat'
      }
    }

    /**
     * @param {'chat' | 'code'} mode - chosen mode.
     */
    function writeMode (mode) {
      try {
        window.localStorage.setItem(MODE_KEY, mode)
      } catch {
        /* a private-mode browser keeps the switch session-local */
      }
    }

    const infoCache = { value: undefined, pending: undefined }

    /**
     * Conversation mode, shared by the switch and the sidebar filter.
     *
     * The displayed Session decides it: a Session in the chat Workspace is chat
     * mode, any other Session is code mode, and with no Session displayed the
     * last chosen mode stands in. Keeping one derivation means the sidebar can
     * never hide the Session on screen.
     * @type {{
     *   probe: { sessionId: string, isChat: boolean } | undefined,
     *   fallback: 'chat' | 'code',
     *   listeners: Set<() => void>,
     * }}
     */
    const modeStore = {
      probe: undefined,
      fallback: readMode(),
      listeners: new Set(),
      /** @returns {'chat' | 'code'} the effective mode. */
      mode () {
        const probe = this.probe
        if (probe === undefined || probe === null) return this.fallback
        return probe.isChat ? 'chat' : 'code'
      },
      /** @param {{ sessionId: string, isChat: boolean } | undefined} value - displayed Session. */
      publishProbe (value) {
        this.probe = value
        this.emit()
      },
      /** @param {'chat' | 'code'} value - explicit choice. */
      choose (value) {
        this.fallback = value
        writeMode(value)
        this.emit()
      },
      /** Notify every subscriber. */
      emit () {
        for (const listener of this.listeners) listener()
      },
      /**
       * @param {() => void} listener - re-render callback.
       * @returns {() => void} unsubscribe.
       */
      subscribe (listener) {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }

    /**
     * Geometry of the host's sidebar window-chrome strip — the row the collapse
     * control sits in. That strip is host-private (no slot, and every cell around
     * it clips its children), so when the shell renders one the switch is drawn
     * as a frame-level overlay anchored to the real collapse control instead of
     * inside the sidebar subtree. Without such a strip the switch stays in the
     * header's leading cell.
     * @type {{ value: { present: boolean, toggleLeft?: number, toggleCenterY?: number }, listeners: Set<() => void> }}
     */
    const chrome = {
      value: { placement: 'header', tabsLeft: undefined, tabsCenterY: undefined },
      listeners: new Set(),
      /**
       * @param {{ placement?: 'section' | 'header' | 'hidden', right?: number, centerY?: number, left?: number, top?: number, tabsLeft?: number, tabsCenterY?: number }} value - measured placement.
       */
      publish (value) {
        const current = this.value
        if (
          current.placement === value.placement
          && current.right === value.right
          && current.centerY === value.centerY
          && current.left === value.left
          && current.top === value.top
          && current.tabsLeft === value.tabsLeft
          && current.tabsCenterY === value.tabsCenterY
        ) return
        this.value = value
        for (const listener of this.listeners) listener()
      },
      /**
       * @param {() => void} listener - re-render callback.
       * @returns {() => void} unsubscribe.
       */
      subscribe (listener) {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }

    /**
     * Re-measure the shell: the sidebar chrome strip when the shell renders one,
     * and the sidebar's width (the conversation column's left edge), which tells
     * a collapsed rail apart from an expanded column.
     */

    /**
     * Where the conversation tab row ends, for the sources button.
     * @returns {{ right: number | undefined, centerY: number | undefined }} anchored to
     * the trailing view buttons so the button sits beside the tabs.
     */
    function measureTabs () {
      if (typeof document === 'undefined') return { left: undefined, centerY: undefined }
      const tabs = document.querySelector('[class*="tabs"] [class*="viewTabs"]')
      const anchor = tabs === null ? null : tabs
      if (anchor === null) return { left: undefined, centerY: undefined }
      const rect = anchor.getBoundingClientRect()
      if (rect.height === 0) return { left: undefined, centerY: undefined }
      // Sit right after the tab group (past the "…" overflow button), using the same
      // rhythm as the host's own tab spacing.
      return { left: rect.right + 14, centerY: rect.top + rect.height / 2 }
    }

    function refreshChrome () {
      if (typeof document === 'undefined') return
      const header = document.querySelector('header[data-window-drag]')
      const headerRect = header === null ? undefined : header.getBoundingClientRect()
      // Before the shell lays the window out, rects read as zero; measuring then says
      // nothing about the sidebar. Keep the previous answer and measure again later.
      if (headerRect !== undefined && (headerRect.width === 0 || headerRect.left === 0)) return
      const sidebarWidth = headerRect === undefined ? window.innerWidth : headerRect.left
      // A collapsed rail is identified by the sidebar's own width, not by the section
      // row: mid-animation that row can still be wide, and drawing the switch then
      // lands it on the window's traffic lights.
      if (sidebarWidth < 200) {
        const railTabs = measureTabs()
        chrome.publish({ placement: 'hidden', tabsLeft: railTabs.left, tabsCenterY: railTabs.centerY })
        return
      }
      const tabs = measureTabs()
      const section = document.querySelector('[data-sidebar-workspace-header]')
      const sectionRect = section === null ? undefined : section.getBoundingClientRect()
      if (sectionRect !== undefined && sectionRect.width > 0) {
        chrome.publish({
          placement: 'section',
          right: sectionRect.right,
          centerY: sectionRect.top + sectionRect.height / 2,
          tabsLeft: tabs.left,
          tabsCenterY: tabs.centerY,
        })
        return
      }
      // No section row yet: keep the switch in the conversation header cell instead
      // of drawing nothing.
      chrome.publish({
        placement: 'header',
        left: headerRect === undefined ? 0 : headerRect.left + 22,
        top: headerRect === undefined ? 12 : headerRect.top + 12,
        tabsLeft: tabs.left,
        tabsCenterY: tabs.centerY,
      })
    }

    /**
     * Track the sidebar chrome strip across resizes and sidebar toggles.
     * @returns {{ placement?: 'section' | 'header' | 'hidden', right?: number, centerY?: number, left?: number, top?: number }} placement.
     */
    function useChrome () {
      const [value, setValue] = React.useState(chrome.value)
      React.useEffect(() => {
        const sync = () => setValue(chrome.value)
        const release = chrome.subscribe(sync)

        // The sidebar (and with it the desktop chrome strip) can mount a frame or
        // more after the header, so one measurement at mount is not enough: keep
        // re-measuring briefly until the strip is found or the budget runs out.
        let timer = 0
        let attempts = 0
        let lastSignature = ''
        let stableTicks = 0
        // Adopting the store after subscribing matters: the first publish can land
        // while another instance is subscribing, and `publish` is a no-op afterwards
        // (unchanged value), which used to leave this instance stuck on the initial
        // snapshot and therefore render nothing.
        const adopt = () => setValue(chrome.value)
        const signatureOf = () => {
          const section = document.querySelector('[data-sidebar-workspace-header]')
          if (section === null) return 'none'
          const rect = section.getBoundingClientRect()
          return Math.round(rect.width) + ':' + Math.round(rect.left) + ':' + Math.round(rect.top)
        }
        const settle = () => {
          const signature = signatureOf()
          if (signature === lastSignature) stableTicks += 1
          else { lastSignature = signature; stableTicks = 0 }
          refreshChrome()
          adopt()
          attempts += 1
          // Keep going until the shell has settled for a while, so a window that is
          // still being laid out cannot freeze a provisional answer.
          if ((chrome.value.placement === 'section' && stableTicks >= 4) || attempts > 120) {
            if (timer !== 0) window.clearInterval(timer)
            timer = 0
          }
        }
        refreshChrome()
        adopt()
        timer = window.setInterval(settle, 120)
        const frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(settle) : 0

        const onResize = () => { refreshChrome() }
        window.addEventListener('resize', onResize)
        window.addEventListener('focus', onResize)
        document.addEventListener('visibilitychange', onResize)
        const observed = document.querySelector('header[data-window-drag]') ?? document.querySelector('[class*="topStrip"]')
        const observer = observed !== null && observed !== undefined && typeof ResizeObserver === 'function'
          ? new ResizeObserver(onResize)
          : undefined
        if (observer !== undefined) observer.observe(observed)

        // The sidebar row can mount, unmount or come back at any time — a drawer, a
        // narrow window, the user reopening the rail. Watch for it appearing or
        // disappearing and re-measure only on that change.
        let rowSignature = ''
        let watchFrame = 0
        const rowState = () => {
          const section = document.querySelector('[data-sidebar-workspace-header]')
          const header = document.querySelector('header[data-window-drag]')
          const sectionRect = section === null ? null : section.getBoundingClientRect()
          const headerRect = header === null ? null : header.getBoundingClientRect()
          return [
            sectionRect === null ? 'none' : Math.round(sectionRect.width) + ':' + Math.round(sectionRect.left) + ':' + Math.round(sectionRect.top),
            headerRect === null ? 'none' : Math.round(headerRect.left),
          ].join('|')
        }
        rowSignature = rowState()
        const watch = () => {
          if (watchFrame !== 0) return
          watchFrame = requestAnimationFrame(() => {
            watchFrame = 0
            const signature = rowState()
            if (signature === rowSignature) return
            rowSignature = signature
            refreshChrome()
          })
        }
        const domObserver = typeof MutationObserver === 'function' ? new MutationObserver(watch) : undefined
        if (domObserver !== undefined) domObserver.observe(document.body, { childList: true, subtree: true })
        return () => {
          window.removeEventListener('resize', onResize)
          window.removeEventListener('focus', onResize)
          document.removeEventListener('visibilitychange', onResize)
          if (timer !== 0) window.clearInterval(timer)
          if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
          if (observer !== undefined) observer.disconnect()
          if (domObserver !== undefined) domObserver.disconnect()
          if (watchFrame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(watchFrame)
          release()
        }
      }, [])
      return value
    }

    /**
     * Subscribe to the Host description once it has loaded.
     * @returns {object | undefined} the Host answer.
     */
    function useInfo () {
      const [value, setValue] = React.useState(() => infoCache.value)
      // Depend on the health flag, never on the payload object: a rejected answer is a
      // fresh object every time, and keying the retry on it spun a request loop.
      const healthy = value !== undefined && value.ok === true
      React.useEffect(() => {
        if (healthy) return undefined
        let live = true
        let timer = 0
        let attempts = 0
        const load = () => {
          loadInfo(true).then(next => {
            if (!live) return
            if (next?.ok === true) { setValue(next); return }
            attempts += 1
            if (attempts < 15) timer = window.setTimeout(load, 800)
          }, () => {
            if (!live) return
            attempts += 1
            if (attempts < 15) timer = window.setTimeout(load, 800)
          })
        }
        load()
        return () => {
          live = false
          if (timer !== 0) window.clearTimeout(timer)
        }
      }, [healthy])
      return value
    }

    /**
     * Read the Host description of chat mode, sharing one request at a time.
     * @param {boolean} force - ignore the cached value.
     * @returns {Promise<object>} the Host answer.
     */
    function loadInfo (force) {
      if (force !== true && infoCache.value !== undefined) return Promise.resolve(infoCache.value)
      if (infoCache.pending !== undefined) return infoCache.pending
      const pending = (async () => {
        const response = await fetch(INFO_ROUTE, { headers: { accept: 'application/json' } })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const payload = await response.json()
        // A Host that is still starting answers `ok: false`; caching that would pin
        // a failed state for the whole window, so only a healthy answer is kept.
        if (payload !== null && typeof payload === 'object' && payload.ok === true) infoCache.value = payload
        return payload
      })()
      infoCache.pending = pending
      const settle = () => { infoCache.pending = undefined }
      pending.then(settle, settle)
      return pending
    }

    /**
     * Resolve one dictionary key, re-rendering when the locale changes.
     * @param {object} ctx - client plugin context.
     * @returns {(key: string) => string} translate function.
     */
    function useTranslate (ctx) {
      const [revision, setRevision] = React.useState(0)
      React.useEffect(() => ctx.locale.subscribe(() => setRevision(count => count + 1)), [ctx])
      return React.useMemo(() => ctx.locale.bind('dsh-plugin-chat'), [ctx, revision])
    }

    /**
     * Client services are read on use instead of declared as hard dependencies:
     * a hard `inject` holds the whole plugin in "loading" until that service
     * mounts, which left the switch missing for a while after the app opened.
     * @param {object} ctx - client plugin context.
     * @param {string} name - service key.
     * @returns {any} the service, or undefined when this shell has none.
     */
    function service (ctx, name) {
      return typeof ctx.get === 'function' ? ctx.get(name) : undefined
    }

    /**
     * Open one Workspace's Session through the Workspace UI service.
     * @param {object} ctx - client plugin context.
     * @param {string | undefined} workspaceId - target Workspace, undefined to inherit.
     * @param {{ agentPreset?: string }} options - Session choices.
     */
    function startSession (ctx, workspaceId, options) {
      const ui = service(ctx, 'uiWorkspace')
      if (ui === undefined || typeof ui.startSession !== 'function') throw new Error('workspace-ui-unavailable')
      ui.startSession(workspaceId, options)
    }

    /**
     * Resolve the client-side id of the chat Workspace, creating the record
     * through the Client service when the Host's row has not arrived yet.
     * @param {object} ctx - client plugin context.
     * @param {object} info - Host answer.
     * @param {readonly object[]} items - current Workspace rows.
     * @returns {Promise<string>} workspace id.
     */
    async function resolveChatWorkspace (ctx, info, items) {
      if (info === undefined || info.ok !== true || typeof info.workspaceId !== 'string') {
        throw new Error('chat-workspace')
      }
      const known = Array.isArray(items)
        ? items.find(item => item !== undefined && (item.workspaceId === info.workspaceId || item.path === info.workspacePath))
        : undefined
      if (known !== undefined) return known.workspaceId
      const workspaces = service(ctx, 'workspaces')
      if (workspaces === undefined) throw new Error('chat-workspace')
      const created = await workspaces.create({ path: info.workspacePath })
      if (typeof created?.workspaceId !== 'string') return info.workspaceId
      // The create request carries only a path, so name the fresh record the way
      // the Host intends instead of leaving the directory basename in the sidebar.
      if (typeof info.workspaceTitle === 'string' && info.workspaceTitle !== '') {
        try {
          await workspaces.rename(created.workspaceId, info.workspaceTitle)
        } catch {
          /* a rename failure leaves the basename, which is still usable */
        }
      }
      return created.workspaceId
    }

    /**
     * Pick the Workspace "写代码" returns to: the last listed row that is not
     * the chat Workspace.
     * @param {readonly object[]} items - current Workspace rows.
     * @param {string | undefined} chatWorkspaceId - chat Workspace id.
     * @returns {string | undefined} workspace id, or undefined to inherit.
     */
    function pickCodeWorkspace (items, chatWorkspaceId) {
      if (!Array.isArray(items)) return undefined
      for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index]
        if (item !== undefined && item.workspaceId !== chatWorkspaceId) return item.workspaceId
      }
      return undefined
    }

    /**
     * Open the chat Workspace's blank Session under the chat preset.
     * @param {object} ctx - client plugin context.
     * @param {readonly object[]} items - current Workspace rows.
     */
    async function openChatSession (ctx, items) {
      const info = await loadInfo(true)
      const workspaceId = await resolveChatWorkspace(ctx, info, items)
      startSession(ctx, workspaceId, { agentPreset: CHAT_PRESET, whenDraftExists: 'keep' })
    }

    /**
     * Find the host's add-workspace header button by its icon.
     * @returns {HTMLButtonElement | undefined} the button, when present.
     */
    function findAddWorkspaceButton () {
      if (typeof document === 'undefined') return undefined
      const icon = document.querySelector('[data-sidebar-workspace-header] [data-icon="' + ADD_WORKSPACE_ICON + '"]')
      const button = icon === null ? null : icon.closest('button')
      return button === null ? undefined : button
    }

    /**
     * Build the mode switch component bound to one client context.
     * @param {object} ctx - client plugin context.
     * @returns {Function} React component.
     */
    function createModeSwitch (ctx) {
      /**
       * @param {object} props - standard slot props.
       * @returns {object} React element.
       */
      return function ChatModeSwitch (props) {
        const placement = useChrome()
        const t = useTranslate(ctx)
        const useWorkspaces = props.useWorkspaces
        const items = typeof useWorkspaces === 'function' ? useWorkspaces(snapshot => snapshot.items) : EMPTY_ITEMS
        const [revision, setRevision] = React.useState(0)
        const [busy, setBusy] = React.useState(false)
        const [error, setError] = React.useState('')

        React.useEffect(() => modeStore.subscribe(() => setRevision(count => count + 1)), [])

        const probe = modeStore.probe
        const mode = modeStore.mode()


        /**
         * Switch mode and open the Session that belongs to it.
         * @param {'chat' | 'code'} next - requested mode.
         */
        const select = async (next) => {
          if (busy) return
          // With a Session displayed, the active segment is a no-op. Without
          // one, every click opens a Session of that mode.
          if (probe !== undefined && probe !== null && next === mode) return
          setBusy(true)
          setError('')
          try {
            const info = await loadInfo(true)
            if (next === 'chat') {
              await openChatSession(ctx, items)
            } else {
              const target = pickCodeWorkspace(items, info?.workspaceId)
              startSession(ctx, target, { whenDraftExists: 'keep' })
            }
            modeStore.choose(next)
          } catch (failure) {
            const reason = messageOf(failure)
            setError(reason === 'chat-workspace' ? t('chatWorkspaceFailed') : reason === '' ? t('openFailed') : reason)
          } finally {
            setBusy(false)
          }
        }

        const segment = (value, glyph, label, hint) => h('button', {
          type: 'button',
          className: 'dpc-seg',
          'aria-pressed': mode === value ? 'true' : 'false',
          'aria-label': label,
          title: hint,
          disabled: busy,
          onClick: (event) => {
            event.preventDefault()
            event.stopPropagation()
            void select(value)
          },
        }, h('svg', {
          className: 'dpc-glyph',
          viewBox: '0 0 16 16',
          width: 13,
          height: 13,
          'aria-hidden': 'true',
          focusable: 'false',
        }, glyph.map((d, index) => h('path', {
          key: index,
          d,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }))))

        const inSection = placement.placement === 'section'
        const inHeader = placement.placement === 'header'
        // One instance decides its own place, so there is no handoff between two
        // rendered variants. A collapsed rail draws nothing at all.
        if (!inSection && !inHeader) return null

        const style = inSection
          ? {
              position: 'fixed',
              left: placement.right - 12,
              top: placement.centerY,
              transform: 'translate(-100%, -50%)',
              zIndex: 60,
            }
          : {
              position: 'fixed',
              left: placement.left,
              top: placement.top,
              zIndex: 60,
            }

        const title = error === '' ? t('modeGroup') : t('openFailed') + '：' + error
        // In the section row the action buttons are pressed left to open the space
        // the switch occupies at the row's right end.
        const rowRule = inSection
          ? '[data-sidebar-workspace-header] [class*="headerActions"]{margin-right:70px !important}'
          : ''
        return h('div', { className: 'dpc-mode', style },
          h('style', null, SWITCH_CSS + rowRule),
          h('div', {
            className: 'dpc-switch',
            role: 'group',
            'aria-label': t('modeGroup'),
            title,
            'data-error': error === '' ? 'false' : 'true',
          },
          segment('chat', CHAT_GLYPH, t('chat'), t('chatHint')),
          segment('code', CODE_GLYPH, t('code'), t('codeHint'))))
      }
    }

    /**
     * Invisible Session-header entry that publishes which mode the displayed
     * Session belongs to. It lives in the Session-scoped actions seat because
     * that seat is the one that receives the Session identity; it renders
     * nothing, so the row keeps its layout.
     * @param {object} ctx - client plugin context.
     * @returns {Function} React component returning null.
     */
    function createModeProbe (ctx) {
      return function ChatModeProbe (props) {
        const sessionId = props.sessionId
        const useSessions = props.useSessions
        const cwd = typeof useSessions === 'function' && sessionId !== undefined
          ? props.useSessions(snapshot => snapshot.byId[sessionId]?.cwd)
          : undefined
        const info = useInfo()
        const isChat = typeof cwd === 'string' && typeof info?.workspacePath === 'string' && cwd === info.workspacePath
        const key = sessionId === undefined ? undefined : String(sessionId)

        React.useEffect(() => {
          if (key === undefined) return undefined
          modeStore.publishProbe({ sessionId: key, isChat })
          return () => {
            const current = modeStore.probe
            if (current !== undefined && current.sessionId === key) modeStore.publishProbe(undefined)
          }
        }, [key, isChat])

        // The same session binding carries the tool results the answers cite, so the
        // hover card can show the real search result for a cited URL.
        React.useEffect(() => {
          if (key === undefined) return undefined
          const sessions = service(ctx, 'sessions')
          const binding = sessions === undefined || typeof sessions.binding !== 'function' ? undefined : sessions.binding(key)
          if (binding === undefined || binding === null) return undefined
          const source = binding.eventSource
          const read = () => { indexSources(source.getSnapshot()) }
          read()
          return source.subscribe(read)
        }, [key])

        return null
      }
    }

    /**
     * Map one Host failure reason onto localized text.
     * @param {(key: string) => string} t - translate function.
     * @param {unknown} reason - Host reason token.
     * @returns {string} message.
     */
    function reasonText (t, reason) {
      switch (reason) {
        case 'empty': return t('reasonEmpty')
        case 'too-long': return t('reasonTooLong')
        case 'storage': return t('reasonStorage')
        case 'missing': return t('reasonMissing')
        case 'body': return t('reasonBody')
        case 'method': return t('reasonMethod')
        default: return t('unsupported')
      }
    }

    /** Styles for a stamped citation marker, matching the web chat's raised index. */
    const CITATION_CSS = [
      // The host may render a citation as a superscript link with its own inline
      // style, so the layout properties here have to win outright.
      // Inverted against the page: dark chip on a light theme, light chip on a dark theme,
      // slightly larger and perfectly round.
      // The badge picture is the SVG inside the chip; this class only removes inherited
      // link decoration. Shape and colour live in the inline style and the SVG.
      '.dpc-cite{text-decoration:none !important;background:none !important;border:0 !important;overflow:visible !important}',
      '.dpc-cite>svg{display:inline-block !important;overflow:visible !important}',
      '.dpc-cite[data-dpc-bare="true"]{cursor:default;opacity:.72}',
      '@media (hover:hover){.dpc-cite:hover{opacity:.82}}',
      // A normalised source entry: ordinal, site icon, then the title as the link.
      '.dpc-src-index{color:var(--dsw-alias-label-tertiary,#8a8f98);font-variant-numeric:tabular-nums}',
      '.dpc-src-icon{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;margin:0 6px 0 1px;vertical-align:-2px;color:var(--dsw-alias-label-link,#7aa7e0)}',
      '.dpc-src-icon>svg{display:block;width:14px;height:14px}',
      '.dpc-src-favicon{display:none;width:14px;height:14px;border-radius:3px;object-fit:contain}',
      '.dpc-src-icon[data-dpc-loaded="true"]>svg{display:none}',
      '.dpc-src-icon[data-dpc-loaded="true"]>.dpc-src-favicon{display:block}',
      '.dpc-sources{margin-top:22px}',
      '.dpc-sources-title{font-size:15px;line-height:22px;font-weight:600;color:var(--dsw-alias-label-primary,inherit);margin:0 0 8px}',
      '.dpc-sources-list{display:flex;flex-direction:column;gap:6px}',
      '.dpc-sources-row{display:flex;align-items:center;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary,inherit)}',
      '.dpc-sources-row .dpc-src-index{min-width:16px;margin-right:2px}',
      '.dpc-src-title{color:inherit !important;text-decoration:none !important;border-bottom:0 !important}',
      '@media (hover:hover){.dpc-src-title:hover{text-decoration:underline !important}}',
    ]

    /**
     * Turn a rendered citation link into the raised index badge.
     *
     * Chat answers cite sources as `[[1]](url)`, which the host renders as an
     * ordinary link carrying a glyph and the literal `[1]`. Only a class and a
     * data attribute are written here — the link keeps its href and its click
     * behavior — so a streamed re-render simply gets stamped again.
     * @param {Array<object>} entries - cited sources in document order.
     */

    /** Inline style of one chip: the picture is an SVG circle, so CSS cannot reshape it. */
    const CHIP_STYLE = [
      'display:inline-block !important',
      'width:18px !important',
      'height:18px !important',
      'min-width:18px !important',
      'padding:0 !important',
      'margin:0 2px !important',
      'border:0 !important',
      'border-radius:0 !important',
      'background:none !important',
      'box-shadow:none !important',
      'overflow:visible !important',
      'text-decoration:none !important',
      'line-height:0 !important',
      'font-size:0 !important',
      'vertical-align:-3px',
      'position:relative',
    ].join(';')

    /**
     * Draw one citation badge.
     *
     * The badge is a real SVG circle inside an 18px box, so no stylesheet (least of all an
     * older build that used `border-radius` on a content-sized box) can turn it into an
     * ellipse or a rounded square.
     * @param {Element} chip - the citation anchor.
     * @param {boolean} bare - an unresolved number, drawn muted.
     * @param {string} label - the number to show.
     */
    function pinChip (chip, bare, label) {
      const text = label === undefined || label === null ? (chip.dataset.dpcCite ?? '') : String(label)
      if (chip.getAttribute('data-dpc-pinned') !== 'true') {
        chip.setAttribute('style', CHIP_STYLE)
        chip.setAttribute('data-dpc-pinned', 'true')
      }
      if (chip.getAttribute('data-dpc-shown') === text) return
      chip.setAttribute('data-dpc-shown', text)
      chip.setAttribute('aria-label', text === '' ? '引用' : '引用 ' + text)
      const ns = 'http://www.w3.org/2000/svg'
      if (typeof chip.replaceChildren === 'function') chip.replaceChildren()
      else chip.textContent = ''
      const svg = document.createElementNS(ns, 'svg')
      svg.setAttribute('viewBox', '0 0 18 18')
      svg.setAttribute('width', '18')
      svg.setAttribute('height', '18')
      svg.setAttribute('aria-hidden', 'true')
      const circle = document.createElementNS(ns, 'circle')
      circle.setAttribute('cx', '9')
      circle.setAttribute('cy', '9')
      circle.setAttribute('r', '9')
      circle.setAttribute('fill', bare === true ? 'var(--dsw-alias-label-tertiary,#8a8f98)' : 'var(--dsw-alias-label-primary,#111)')
      const number = document.createElementNS(ns, 'text')
      number.setAttribute('x', '9')
      number.setAttribute('y', '9.4')
      number.setAttribute('text-anchor', 'middle')
      number.setAttribute('dominant-baseline', 'middle')
      number.setAttribute('font-size', text.length >= 3 ? '7.5' : text.length === 2 ? '8.5' : '10')
      number.setAttribute('font-weight', '600')
      number.setAttribute('font-family', 'inherit')
      number.setAttribute('fill', 'var(--dsw-alias-bg-base,#fff)')
      number.textContent = text
      svg.appendChild(circle)
      svg.appendChild(number)
      chip.appendChild(svg)
      if (bare === true) chip.setAttribute('data-dpc-bare', 'true')
    }

    function stampCitations (entries) {
      if (typeof document === 'undefined') return
      for (const anchor of document.querySelectorAll('a[href]')) {
        if (anchor.classList.contains('dpc-cite')) continue
        if (anchor.closest(THOUGHT_BODY) !== null) continue
        const text = (anchor.textContent || '').trim()
        // Both shapes occur in the host's markdown: a link labelled `[12]`, and a
        // link whose label is just `12` (rendered as a superscript reference).
        const shaped = CITATION_TEXT.test(text) ? text.slice(1, -1) : (/^\d{1,3}$/.test(text) ? text : undefined)
        if (shaped === undefined) continue
        if (!CITATION_TEXT.test(text) && anchor.closest('p,li,td,th,dd,blockquote,h1,h2,h3,h4,h5,h6') === null) continue
        const number = Number(shaped)
        const resolved = resolveCitation(anchor, entries, number)
        anchor.dataset.dpcCite = String(number)
        if (String(number).length > 1) anchor.dataset.dpcWide = String(String(number).length)
        if (resolved !== undefined) {
          anchor.dataset.dpcUrl = resolved.href
          anchor.dataset.dpcTitle = resolved.title
        }
        anchor.classList.add('dpc-cite')
        pinChip(anchor, false, anchor.dataset.dpcCite)
      }
    }

    /** Elements whose text must never be turned into a citation chip. */
    const CITE_SKIP = 'a,code,pre,script,style,textarea,input,button,kbd,samp'
    /**
     * Host markers for a markdown body that is still streaming. Rewriting its
     * React-owned text nodes desynchronizes reconciliation: the host keeps
     * updating the detached nodes invisibly (the rest of the answer never
     * paints), and the next structural re-render crashes on removeChild /
     * insertBefore, leaving half a citation behind. The rewrite passes wait
     * until the body settles; the host's final re-render re-triggers the
     * observer, so nothing is lost. Never permanent-skip these nodes: the same
     * text node becomes eligible once the marker is gone.
     */
    const STREAMING_BODY = '[data-streaming], [data-variant="think"][data-state="running"]'
    /**
     * The model's own reasoning. Citation numbering is discussed there ("next available
     * number is 6"), so stamping it turns prose about numbers into grey dead badges;
     * the thought block is not part of the answer and never owns a citation.
     */
    const THOUGHT_BODY = '[data-variant="think"]'
    /** Text nodes that sit in a skip element and can be ignored from now on. */
    const bareSkip = new WeakSet()


    /**
     * The last number marker that precedes one link inside its own block.
     *
     * The "`[1] Title — https://…`" layout links the bare URL (the host autolinks it),
     * so the marker is not adjacent to the anchor. Reading back to the nearest marker
     * in the same block still yields the number and the title before the URL.
     * @param {Element} block - the paragraph or list item.
     * @param {Element} link - the anchor to number.
     * @returns {{ index: number, label: string } | undefined} marker and label.
     */
    function markerForLink (block, link) {
      if (typeof document.createTreeWalker !== 'function') return undefined
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null)
      let index
      let label = ''
      let node = walker.nextNode()
      while (node !== null && (node.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
        const text = String(node.nodeValue || '')
        const markers = [...text.matchAll(/\[(\d{1,3})\]/g)]
        if (markers.length > 0) {
          const last = markers[markers.length - 1]
          index = Number(last[1])
          label = text.slice(last.index + last[0].length)
        } else if (index !== undefined) {
          label += text
        }
        node = walker.nextNode()
      }
      if (index === undefined) return undefined
      return { index, label: label.replace(/[—–\-:：\s]+$/, '').trim() }
    }


    /**
     * The label in front of one source link, without its number marker.
     * @param {Element} block - the paragraph or list item.
     * @param {Element} link - the source link.
     * @returns {string} the cleaned label.
     */
    function labelBefore (block, link) {
      let text
      if (typeof document.createRange === 'function') {
        try {
          const range = document.createRange()
          range.setStart(block, 0)
          range.setEndBefore(link)
          text = range.toString()
        } catch {
          text = ''
        }
      }
      if (typeof text !== 'string' || text === '') {
        text = String(block.textContent || '')
      }
      return text
        .replace(/^\s*\[?\d{1,3}\]?\s*[.、,:：]?\s*/, '')
        .replace(/[—–\-:：\s]+$/, '')
        .trim()
    }

    /**
     * Sources the answer cites, in document order, each carrying the number the model
     * gave it.
     *
     * Two layouts occur: an ordered list (`<ol start="13">` …) and the paragraph form
     * the prompt asks for, `[1] [title](url)` on its own line. Both are read in one
     * document-order pass, so the prose number always points at the source it meant.
     * @returns {Array<{ index: number, href: string, title: string, element: Element }>} entries.
     */
    function sourceEntries () {
      const entries = []
      for (const link of document.querySelectorAll('a[href]')) {
        if (link.classList.contains('dpc-cite')) continue
        if (link.closest('.dpc-mode') !== null) continue
        const block = link.closest('li,p,blockquote,td,h1,h2,h3,h4,h5,h6') ?? link.parentElement
        if (block === null) continue
        const anchorText = (link.textContent || '').trim()
        if (anchorText.startsWith('[')) continue
        // A normalised entry carries its number, because its `[n]` marker is gone.
        const preset = link.dataset === undefined ? Number.NaN : Number(link.dataset.dpcIndex)
        let index = Number.isFinite(preset) && preset > 0 ? preset : markerBefore(link)
        let title = anchorText
        if (index === undefined) {
          // A written `[n]` marker outranks the list position: answers often number
          // entries 1, 3, 9 while the ordered list only counts 1, 2, 3.
          const found = markerForLink(block, link)
          if (found !== undefined) {
            index = found.index
            if (/^https?:\/\//i.test(anchorText) || anchorText === '') title = found.label === '' ? anchorText : found.label
          }
        }
        if (index === undefined) index = listIndexOf(link)
        // A linked bare URL leaves the title in the text in front of it.
        if (title === '' || /^https?:\/\//i.test(title)) {
          const label = labelBefore(block, link)
          if (label !== '') title = label
        }
        if (title === '' || title.startsWith('[')) continue
        entries.push({ index, href: link.getAttribute('href') ?? '', title, element: link })
      }
      return entries
    }

    /**
     * The number an ordered list gives one of its links.
     * @param {Element} link - a link inside the list.
     * @returns {number | undefined} the number, when the link is a list entry.
     */
    function listIndexOf (link) {
      const item = link.closest('li')
      const list = item === null ? null : item.parentElement
      if (item === null || list === null || list.tagName !== 'OL') return undefined
      const items = [...list.children].filter(child => child.tagName === 'LI')
      if (items.length < 2) return undefined
      const position = items.indexOf(item)
      if (position < 0) return undefined
      if (item.querySelector(':scope > a[href]') !== link) return undefined
      const start = Number(list.getAttribute('start') ?? 1)
      const base = Number.isFinite(start) && start > 0 ? start - 1 : 0
      return base + position + 1
    }

    /**
     * Read the `[1]` / `1.` marker that precedes one link.
     * @param {Element} link - the source link.
     * @returns {number | undefined} the marker number, when present.
     */
    function markerBefore (link) {
      let node = link.previousSibling
      for (let step = 0; step < 4 && node !== null; step += 1) {
        if (node.nodeType === 3) {
          const text = String(node.nodeValue || '')
          const match = /\[?(\d{1,3})\]?\s*[.、,:：]?\s*$/.exec(text)
          if (match !== null) return Number(match[1])
          if (text.trim() !== '') return undefined
          node = node.previousSibling
          continue
        }
        if (node.nodeType !== 1) { node = node.previousSibling; continue }
        const text = String(node.textContent || '')
        if (text.trim() === '') { node = node.previousSibling; continue }
        const match = /\[?(\d{1,3})\]?\s*[.、,:：]?\s*$/.exec(text)
        return match === null ? undefined : Number(match[1])
      }
      return undefined
    }

    /**
     * Find the source with one exact number.
     * @param {Node} node - the citation (link or text node).
     * @param {Array<object>} entries - sources in document order.
     * @param {number} absolute - the number the answer used.
     * @returns {{ href: string, title: string } | undefined} the source.
     */
    function resolveCitation (node, entries, absolute) {
      let preceding
      for (const entry of entries) {
        if (entry.index !== absolute) continue
        if ((node.compareDocumentPosition(entry.element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) return entry
        preceding = entry
      }
      return preceding
    }

    /**
     * Repair citations the model wrote as bare `[n]` instead of a link, using the
     * numbered source list that applies to that sentence.
     */
    function stampBareCitations (known) {
      if (typeof document === 'undefined' || typeof NodeFilter === 'undefined') return
      const entries = known === undefined ? sourceEntries() : known
      // The model no longer writes a source list, so the ledger (or the turn's search
      // results) is normally the only place a number can be resolved. Chips are still
      // created here and linked later by applySourceSections.
      if (entries.length === 0 && ledgerCache.sources.length === 0 && turnSources.size === 0) return
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null)
      let budget = 8000
      let node = walker.nextNode()
      while (node !== null && budget > 0) {
        budget -= 1
        const value = node.nodeValue
        const current = node
        node = walker.nextNode()
        if (value === null || value.indexOf('[') < 0 || bareSkip.has(current)) continue
        const parent = current.parentElement
        if (parent === null) { bareSkip.add(current); continue }
        if (parent.closest(CITE_SKIP) !== null) { bareSkip.add(current); continue }
        // A streaming body is still owned by the host's incremental renderer.
        if (parent.closest(STREAMING_BODY) !== null) continue
        // The thinking block talks about numbering; it is not the answer.
        if (parent.closest(THOUGHT_BODY) !== null) continue
        const pattern = /\[(\d{1,3})\]/g
        if (!pattern.test(value)) continue
        pattern.lastIndex = 0
        // Without any source list there is nothing to point at, and rewriting arbitrary
        // text would put chips in places like the sidebar's titles. Deliberately not
        // marked: during streaming the list is written after the prose.
        const fragment = document.createDocumentFragment()
        let cursor = 0
        let match = pattern.exec(value)
        while (match !== null) {
          fragment.appendChild(document.createTextNode(value.slice(cursor, match.index)))
          const number = Number(match[1])
          const resolved = resolveCitation(current, entries, number)
          const display = number
          const chip = document.createElement('a')
          chip.className = 'dpc-cite dpc-cite-bare'
          pinChip(chip, true, String(display))
          chip.dataset.dpcCite = String(display)
          if (String(display).length > 1) chip.dataset.dpcWide = String(String(display).length)
          if (resolved === undefined) {
            chip.dataset.dpcBare = 'true'
          } else {
            chip.setAttribute('href', resolved.href)
            chip.dataset.dpcUrl = resolved.href
            if (resolved.title !== '') chip.dataset.dpcTitle = resolved.title
          }
          fragment.appendChild(chip)
          cursor = match.index + match[0].length
          match = pattern.exec(value)
        }
        fragment.appendChild(document.createTextNode(value.slice(cursor)))
        if (current.parentNode !== null) current.parentNode.replaceChild(fragment, current)
      }
    }



    /**
     * Render source entries as "number, site icon, clickable title".
     *
     * Answers usually link the bare URL and leave the title as plain text, so the list
     * read `[1] Title — https://…`. Each block that consists only of numbered entries
     * is rebuilt in the web chat's style: the ordinal (or the list's own marker), the
     * site's favicon, and the title as the link. Blocks that also carry prose are left
     * to the line-break pass so body text is never rewritten.
     * @param {Array<object>} entries - cited sources in document order.
     */
    function formatSourceEntries (entries) {
      if (typeof document === 'undefined') return
      const byBlock = new Map()
      for (const entry of entries) {
        const element = entry.element
        const block = element === undefined ? null : element.closest('li,p')
        if (block === null || block === undefined) continue
        if (block.closest('.dpc-mode') !== null) continue
        if (block.closest(STREAMING_BODY) !== null) continue
        const list = byBlock.get(block)
        if (list === undefined) byBlock.set(block, [entry])
        else list.push(entry)
      }
      for (const [block, list] of byBlock) {
        if (block.querySelector('.dpc-src-title') !== null) continue
        const text = (block.textContent || '').trim()
        // Only a block that starts with a marker is a source entry.
        if (!/^\[?\d{1,3}\]?\s*[.、,:：]?\s/.test(text)) continue
        const links = [...block.querySelectorAll('a[href]')].filter(link => !link.classList.contains('dpc-cite'))
        // Every link must belong to an entry, otherwise the block carries prose too.
        if (links.length !== list.length) continue
        const usable = list.every(entry => {
          const title = entry.title === undefined ? '' : entry.title
          return title !== '' && !/^https?:\/\//i.test(title)
        })
        if (!usable) continue
        const ordered = [...list].sort((left, right) => (
          (left.element.compareDocumentPosition(right.element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ? -1 : 1
        ))
        // The ordinal is written out and the list marker is dropped, so the number in
        // the list is always the citation number (an answer may number 1, 3, 9).
        if (block.tagName === 'LI') block.style.listStyle = 'none'
        block.textContent = ''
        ordered.forEach((entry, position) => {
          if (position > 0) block.appendChild(document.createElement('br'))
          const ordinal = document.createElement('span')
          ordinal.className = 'dpc-src-index'
          ordinal.textContent = entry.index + '.'
          block.appendChild(ordinal)
          block.appendChild(document.createTextNode(' '))
          block.appendChild(sourceIcon(entry.href))
          const anchor = document.createElement('a')
          anchor.className = 'dpc-src-title'
          anchor.setAttribute('href', entry.href)
          anchor.setAttribute('rel', 'noopener noreferrer')
          anchor.dataset.dpcIndex = String(entry.index)
          anchor.textContent = entry.title
          block.appendChild(anchor)
        })
        // The markers are gone once rebuilt; the attribute above keeps re-scans stable.
        block.setAttribute('data-dpc-source-run', 'true')
      }
    }

    /** Glyph shown when a site has no usable favicon: a link globe. */
    const GLOBE_GLYPH = ['M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8Z', 'M8 1.8c1.7 1.7 2.6 3.9 2.6 6.2S9.7 12.5 8 14.2C6.3 12.5 5.4 10.3 5.4 8S6.3 3.5 8 1.8Z', 'M1.9 8h12.2']



    /**
     * The globe glyph as a React element (the DOM version cannot be a child).
     * @returns {object} React element.
     */
    function globeIcon () {
      return h('svg', {
        className: 'dpc-src-globe',
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.15,
        strokeLinecap: 'round',
        'aria-hidden': 'true',
      }, GLOBE_GLYPH.map((d, index) => h('path', { key: index, d })))
    }

    /**
     * One source's site icon, with the globe as the fallback.
     * @param {{ url: string }} props - the source URL.
     * @returns {object} React element.
     */
    function SourceFavicon (props) {
      const [failed, setFailed] = React.useState(false)
      let origin
      try {
        origin = new URL(props.url).origin
      } catch {
        origin = undefined
      }
      if (failed || origin === undefined) return globeIcon()
      return h('img', {
        className: 'dpc-src-fav',
        src: origin + '/favicon.ico',
        alt: '',
        onError: () => setFailed(true),
      })
    }

    /** Open state of the sources drawer, shared by the button and the panel. */
    const sourcesPanel = {
      open: false,
      forSession: undefined,
      listeners: new Set(),
      /**
       * @param {boolean} open - desired state.
       * @param {string | undefined} forSession - conversation the panel belongs to.
       */
      set (open, forSession) {
        this.open = open
        this.forSession = forSession
        for (const listener of this.listeners) listener()
      },
      /**
       * @param {() => void} listener - re-render callback.
       * @returns {() => void} unsubscribe.
       */
      subscribe (listener) {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }

    /** Styles of the sources button and drawer. */
    const SOURCES_CSS = [
      '.dpc-src-launcher,.dpc-src-btn,.dpc-src-backdrop,.dpc-src-drawer{-webkit-app-region:no-drag;pointer-events:auto}',
      // Styled like the host's own tab row: text weight and colour, a soft hover
      // surface, and the count as a muted number instead of a coloured badge.
      // Text only: no border, no fill, no focus ring — just a label that lines up with the
      // host tabs (same 13px/16px box and the same 10px/9px vertical padding).
      '.dpc-src-btn{display:inline-flex !important;align-items:center;gap:6px;height:35px;padding:10px 6px 9px;border:0 !important;outline:none !important;background:transparent !important;box-shadow:none !important;color:var(--dsw-alias-label-tertiary,#adb2b8);font-size:13px;font-weight:500;line-height:16px;white-space:nowrap !important;cursor:pointer;transition:color .12s ease}',
      '.dpc-src-btn-label{white-space:nowrap;line-height:16px}',
      '.dpc-src-btn:focus,.dpc-src-btn:focus-visible{outline:none !important;box-shadow:none !important}',
      // The label never changes: the host styles bare buttons in the tab row, so every
      // interactive state is pinned back to plain text in one colour.
      '.dpc-src-btn:hover,.dpc-src-btn:active,.dpc-src-btn:focus,.dpc-src-btn:focus-visible,.dpc-src-btn[data-open="true"]{background:transparent !important;border:0 !important;box-shadow:none !important;outline:none !important;color:var(--dsw-alias-label-tertiary,#adb2b8) !important}',
      '.dpc-src-btn-count{font-size:12px;font-weight:400;color:var(--dsw-alias-label-caption,#7f858c);font-variant-numeric:tabular-nums;line-height:16px}',
      '.dpc-src-backdrop{position:fixed;inset:0;z-index:200;background:rgba(8,10,14,.32)}',
      '.dpc-src-drawer{position:fixed;top:0;right:0;bottom:0;z-index:201;display:flex;flex-direction:column;width:360px;max-width:86vw;background:var(--dsw-alias-bg-overlay,#1b1b1c);border-left:.5px solid var(--dsw-alias-border-l3,rgba(127,131,140,.35));box-shadow:-18px 0 48px rgba(0,0,0,.28)}',
      '.dpc-src-head{display:flex;align-items:center;gap:8px;padding:14px 16px;border-bottom:.5px solid var(--dsw-alias-border-l3,rgba(127,131,140,.28))}',
      '.dpc-src-head-title{font-size:14px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}',
      '.dpc-src-head-count{font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98)}',
      '.dpc-src-close{margin-left:auto;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#8a8f98);cursor:pointer}',
      '@media (hover:hover){.dpc-src-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,131,140,.2));color:var(--dsw-alias-label-primary,inherit)}}',
      '.dpc-src-body{flex:1;overflow:auto;padding:8px 10px 18px}',
      '.dpc-src-item{display:flex;gap:10px;padding:9px 8px;border-radius:10px;text-decoration:none;color:inherit}',
      '@media (hover:hover){.dpc-src-item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,131,140,.16))}}',
      '.dpc-src-item-index{flex:none;min-width:18px;font-size:12px;line-height:20px;color:var(--dsw-alias-label-tertiary,#8a8f98);font-variant-numeric:tabular-nums;text-align:right}',
      '.dpc-src-item-body{min-width:0;display:flex;flex-direction:column;gap:3px}',
      '.dpc-src-item-head{display:flex;align-items:center;gap:6px;min-width:0}',
      '.dpc-src-item-title{font-size:13px;line-height:19px;color:var(--dsw-alias-label-primary,inherit);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.dpc-src-item-host{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#8a8f98);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dpc-src-empty{padding:18px 10px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#8a8f98)}',
      '.dpc-src-retry{border:0;background:transparent;padding:0;font:inherit;font-size:12px;line-height:18px;color:var(--dsw-alias-label-link,#7aa7e0);cursor:pointer;text-decoration:underline}',
      '.dpc-src-fav{width:14px;height:14px;border-radius:3px;object-fit:contain;flex:none}',
      '.dpc-src-globe{width:14px;height:14px;flex:none;color:var(--dsw-alias-label-link,#7aa7e0)}',
    ].join('\n')

    /**
     * Keep the "来源" button mounted inside the host's tab row.
     *
     * Living in the row means the host's own flex layout, spacing and vertical alignment
     * apply, instead of an overlay that has to be aligned by hand (which overlapped the
     * row's "…" control and sat a few pixels off).
     */
    function syncSourcesButton () {
      if (typeof document === 'undefined') return
      // Only the conversation's own view-tab row: a bare [class*="tabs"] also matches the
      // settings page's tab strip, which put a stray "来源" under it.
      const viewTabs = document.querySelector('[class*="viewTabs"]')
      const row = viewTabs === null ? null : viewTabs.parentElement
      const existing = document.querySelector('.dpc-src-btn')
      if (row === null || modeStore.mode() !== 'chat') {
        if (existing !== null) existing.remove()
        return
      }
      // The stylesheet must exist even when the drawer is closed.
      if (document.getElementById('dsh-plugin-chat-sources-style') === null) {
        const style = document.createElement('style')
        style.id = 'dsh-plugin-chat-sources-style'
        style.textContent = SOURCES_CSS
        document.head.appendChild(style)
      }
      const views = row === null ? null : row.querySelector('[class*="views"]')
      let button = existing
      if (button !== null && button.parentElement !== row) {
        button.remove()
        button = null
      }
      if (button === null) {
        button = document.createElement('button')
        button.type = 'button'
        button.className = 'dpc-src-btn'
        button.title = '查看本次回答的引用来源'
        button.addEventListener('click', () => {
          const current = modeStore.probe
          const sessionId = current === undefined ? undefined : current.sessionId
          sourcesPanel.set(!sourcesPanel.open, sessionId)
          syncSourcesButton()
        })
        row.insertBefore(button, views === null ? null : views)
      }
      // Copy the reference tab's own box so the label shares its baseline exactly, whatever
      // the row's alignment or the tab's paddings are.
      const reference = row.querySelector('[class*="viewTabs"] [class*="tab"]')
      if (reference !== null && reference !== button) {
        const style = getComputedStyle(reference)
        button.style.height = style.height
        button.style.padding = style.padding
        button.style.margin = style.margin
        button.style.lineHeight = style.lineHeight
        button.style.fontSize = style.fontSize
        button.style.fontWeight = style.fontWeight
        button.style.alignSelf = style.alignSelf
        button.style.boxSizing = style.boxSizing
      }
      const current = modeStore.probe
      const sessionId = current === undefined ? undefined : current.sessionId
      const count = sessionId !== undefined && ledgerCache.sessionId === sessionId ? panelSources().length : 0
      const label = '来源' + (count === 0 ? '' : ' ' + count)
      if ((button.textContent || '') !== label) button.textContent = label
      button.dataset.open = sourcesPanel.open ? 'true' : 'false'
    }

    /**
     * The right-hand sources drawer.
     * @returns {Function} React component.
     */
    function createSourcesDrawer () {
      return function SourcesDrawer () {
        const [, bump] = React.useState(0)
        React.useEffect(() => sourcesPanel.subscribe(() => bump(count => count + 1)), [])
        React.useEffect(() => sourcesRevision.subscribe(() => bump(count => count + 1)), [])
        const current = modeStore.probe
        const sessionId = current === undefined ? undefined : current.sessionId
        const open = sourcesPanel.open && sourcesPanel.forSession === sessionId
        React.useEffect(() => modeStore.subscribe(() => {
          if (modeStore.mode() !== 'chat' && sourcesPanel.open) sourcesPanel.set(false)
        }), [])
        React.useEffect(() => {
          if (!open) return undefined
          const onKey = (event) => { if (event.key === 'Escape') sourcesPanel.set(false) }
          window.addEventListener('keydown', onKey)
          if (sessionId !== undefined) refreshLedger(sessionId, true)
          return () => window.removeEventListener('keydown', onKey)
        }, [open, sessionId])
        if (!open) return null
        const sources = panelSources()
        // `idle`/`loading` means the ledger has not answered yet: say so instead of
        // claiming the answer has no sources, which is what made the drawer look broken
        // right after an answer finished.
        const loading = sources.length === 0 && (ledgerCache.state === 'idle' || ledgerCache.state === 'loading')
        const failed = sources.length === 0 && ledgerCache.state === 'error'
        let body
        if (loading) {
          body = h('div', { className: 'dpc-src-empty' }, '正在读取这次回答的来源…')
        } else if (failed) {
          body = h('div', { className: 'dpc-src-empty' },
            '来源读取失败。',
            ' ',
            h('button', {
              type: 'button',
              className: 'dpc-src-retry',
              onClick: () => { if (sessionId !== undefined) refreshLedger(sessionId, true) },
            }, '重试'))
        } else if (sources.length === 0) {
          body = h('div', { className: 'dpc-src-empty' }, '这次回答还没有引用任何来源。')
        } else {
          body = sources.map(item => h('a', {
            key: item.index + ':' + item.url,
            className: 'dpc-src-item',
            href: item.url,
            target: '_blank',
            rel: 'noopener noreferrer',
          },
          h('span', { className: 'dpc-src-item-index' }, String(item.index) + '.'),
          h('span', { className: 'dpc-src-item-body' },
            h('span', { className: 'dpc-src-item-head' },
              h(SourceFavicon, { url: item.url }),
              h('span', { className: 'dpc-src-item-title' }, item.title === '' ? item.url : item.title)),
            h('span', { className: 'dpc-src-item-host' }, hostOf(item.url)))))
        }
        return h('div', { className: 'dpc-src-layer' },
          h('style', null, SOURCES_CSS),
          h('div', { className: 'dpc-src-backdrop', onClick: () => sourcesPanel.set(false) }),
          h('aside', { className: 'dpc-src-drawer', role: 'dialog', 'aria-label': '引用来源' },
            h('div', { className: 'dpc-src-head' },
              h('span', { className: 'dpc-src-head-title' }, '来源'),
              h('span', { className: 'dpc-src-head-count' }, loading ? '读取中' : sources.length + ' 条'),
              h('button', { type: 'button', className: 'dpc-src-close', title: '关闭', onClick: () => sourcesPanel.set(false) }, '✕')),
            h('div', { className: 'dpc-src-body' }, body)))
      }
    }

    /**
     * The host name of one URL, or the URL when it cannot be parsed.
     * @param {string} url - source URL.
     * @returns {string} display host.
     */
    function hostOf (url) {
      try {
        return new URL(url).hostname.replace(/^www\./, '')
      } catch {
        return url
      }
    }

    /**
     * The site icon for one source, with a globe when the site has no favicon.
     * @param {string} href - the source URL.
     * @returns {Element} the icon element.
     */
    function sourceIcon (href) {
      const wrapper = document.createElement('span')
      wrapper.className = 'dpc-src-icon'
      const fallback = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      fallback.setAttribute('viewBox', '0 0 16 16')
      fallback.setAttribute('fill', 'none')
      fallback.setAttribute('stroke', 'currentColor')
      fallback.setAttribute('stroke-width', '1.15')
      fallback.setAttribute('stroke-linecap', 'round')
      fallback.setAttribute('aria-hidden', 'true')
      for (const d of GLOBE_GLYPH) {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        path.setAttribute('d', d)
        fallback.appendChild(path)
      }
      const image = document.createElement('img')
      image.className = 'dpc-src-favicon'
      image.alt = ''
      image.addEventListener('load', () => { wrapper.dataset.dpcLoaded = 'true' })
      image.addEventListener('error', () => {
        wrapper.dataset.dpcLoaded = 'false'
        image.removeAttribute('src')
      })
      try {
        image.src = new URL(href).origin + '/favicon.ico'
      } catch {
        wrapper.dataset.dpcLoaded = 'false'
      }
      wrapper.appendChild(fallback)
      wrapper.appendChild(image)
      return wrapper
    }


    /** Route that returns one conversation's citation ledger. */
    const CITATIONS_ROUTE = '/dsh-plugin-chat/v1/citations'
    /** Heading text a model-written source section uses. */
    const SOURCE_HEADING = /^(参\s*考\s*来\s*源|来\s*源|引\s*用\s*来\s*源|参\s*考\s*资\s*料|sources?|references?)$/i

    /** Ledger of the displayed conversation, fetched from the Host half. */
    const ledgerCache = {
      sessionId: undefined,
      sources: [],
      at: 0,
      /** 'idle' before the first fetch, then 'loading' | 'ready' | 'error'. */
      state: 'idle',
    }

    /**
     * Numbers the transcript resolved on its own (search results, when the model never
     * registered its citations in the ledger). The drawer lists these too, otherwise an
     * answer full of working citations would report "no sources".
     */
    const resolvedSources = new Map()

    /** Revision counter so the button and the drawer redraw when the list changes. */
    const sourcesRevision = {
      value: 0,
      listeners: new Set(),
      bump () {
        this.value += 1
        for (const listener of this.listeners) listener()
      },
      /**
       * @param {() => void} listener - re-render callback.
       * @returns {() => void} unsubscribe.
       */
      subscribe (listener) {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }

    /**
     * The numbers the rendered transcript actually cites, ascending.
     *
     * The drawer is the answer's bibliography, not the ledger's contents: numbering every
     * search result would list sources the answer never mentioned. When the transcript is
     * not rendered yet (nothing to read) the callers fall back to the ledger.
     * @returns {number[]} cited numbers.
     */
    function citedNumbers () {
      const seen = new Set()
      if (typeof document === 'undefined') return []
      // Only the transcript's own answers count: a `[3]` a user typed in a question (or
      // one the sidebar shows in a title) is not a citation and must not add a row.
      const scope = document.querySelectorAll('[data-chat-node-key] .dpc-cite')
      const chips = scope.length > 0 ? scope : document.querySelectorAll('.dpc-cite')
      for (const chip of chips) {
        if (chip.closest(THOUGHT_BODY) !== null) continue
        const value = Number(chip.dataset === undefined ? Number.NaN : chip.dataset.dpcCite)
        if (Number.isFinite(value) && value > 0) seen.add(value)
      }
      return [...seen].sort((left, right) => left - right)
    }

    /**
     * The sources to show for the displayed conversation: every number the answer cites,
     * resolved against the ledger first and the transcript's own resolution second.
     * @returns {{ index: number, title: string, url: string }[]} one entry per number.
     */
    function panelSources () {
      const merged = new Map()
      for (const item of ledgerCache.sources) {
        if (item !== undefined && typeof item.index === 'number') merged.set(item.index, item)
      }
      for (const [index, item] of resolvedSources) {
        if (!merged.has(index)) merged.set(index, item)
      }
      const cited = citedNumbers()
      if (cited.length === 0) return [...merged.values()].sort((left, right) => left.index - right.index)
      const listed = []
      for (const index of cited) {
        const hit = merged.get(index)
        if (hit !== undefined) listed.push(hit)
      }
      return listed
    }

    /**
     * Refresh the ledger for one conversation, at most every two seconds.
     * @param {string} sessionId - the displayed conversation.
     * @param {boolean} [force] - bypass the throttle.
     */
    function refreshLedger (sessionId, force) {
      const now = Date.now()
      if (ledgerCache.sessionId !== sessionId) {
        // Another conversation: never show its numbers here.
        ledgerCache.sessionId = sessionId
        ledgerCache.sources = []
        ledgerCache.at = 0
        ledgerCache.state = 'idle'
        resolvedSources.clear()
      }
      if (force !== true && now - ledgerCache.at < 2000) return
      ledgerCache.at = now
      ledgerCache.state = 'loading'
      sourcesRevision.bump()
      void fetch(CITATIONS_ROUTE + '?session=' + encodeURIComponent(sessionId), { headers: { accept: 'application/json' } })
        .then(response => (response.ok ? response.json() : undefined))
        .then(payload => {
          if (ledgerCache.sessionId !== sessionId) return
          if (payload === undefined || payload === null || payload.ok !== true) {
            ledgerCache.state = 'error'
            sourcesRevision.bump()
            return
          }
          ledgerCache.sources = Array.isArray(payload.sources) ? payload.sources : []
          ledgerCache.at = Date.now()
          ledgerCache.state = 'ready'
          // Draw the chips first, then let the drawer/listeners read the new list.
          applySourceSections()
          sourcesRevision.bump()
        }, () => {
          if (ledgerCache.sessionId !== sessionId) return
          ledgerCache.state = 'error'
          sourcesRevision.bump()
        })
    }

    /**
     * Append a fixed source section at the end of every answer that cites something.
     *
     * One answer is rendered as several step bodies, so the numbers are collected over
     * all of them and the section is drawn on the last one — otherwise it lands in the
     * middle of the reply. A list the model wrote itself is hidden.
     */

    /**
     * Find a trailing list of links that the model wrote as its own source list.
     *
     * Answers that never use `[n]` markers often finish with "主要来源：[title](url)、…".
     * That is a source list in disguise: it belongs in the drawer, not in the transcript.
     * @param {Element} body - one assistant markdown body.
     * @returns {HTMLAnchorElement[] | undefined} the links, when the block looks like a list.
     */
    function harvestLinks (body) {
      const blocks = [...body.querySelectorAll('p, ul, ol')]
      for (let index = blocks.length - 1; index >= 0 && index >= blocks.length - 4; index -= 1) {
        const block = blocks[index]
        const links = [...block.querySelectorAll('a[href]')]
          .filter(anchor => /^https?:/i.test(anchor.getAttribute('href') ?? ''))
        if (links.length < 2) continue
        const total = (block.textContent ?? '').replace(/\s+/g, '').length
        const linked = links.reduce((sum, anchor) => sum + (anchor.textContent ?? '').replace(/\s+/g, '').length, 0)
        if (total === 0 || linked / total < 0.55) continue
        return links
      }
      return undefined
    }

    function applySourceSections () {
      if (typeof document === 'undefined') return
      const ledger = ledgerCache.sources
      const turns = new Map()
      for (const node of document.querySelectorAll('[data-chat-node-key]')) {
        const key = node.getAttribute('data-chat-node-key') ?? ''
        const match = /^(\d+):assistant-step(\d+):/.exec(key)
        if (match === null) continue
        const body = node.querySelector('[data-text-interaction-source], div[class*="_markdown_"]')
        if (body === null) continue
        const steps = turns.get(match[1])
        if (steps === undefined) turns.set(match[1], [{ step: Number(match[2]), body }])
        else steps.push({ step: Number(match[2]), body })
      }
      const groups = [...turns.entries()]
      const before = panelSources().map(item => item.index + ':' + item.url).join('|')
      // The node key's first field is not the stream's turn number, so answers are
      // aligned with the turns from the newest one backwards.
      const base = startedTurns.length - groups.length
      for (let position = 0; position < groups.length; position += 1) {
        const steps = groups[position][1]
        steps.sort((left, right) => left.step - right.step)
        const turn = base >= 0 ? startedTurns[base + position] : undefined
        const searched = turnSources.get(turn) ?? []
        const numbers = []
        for (const { body } of steps) {
          for (const chip of body.querySelectorAll('.dpc-cite')) {
            const value = Number(chip.dataset === undefined ? Number.NaN : chip.dataset.dpcCite)
            if (Number.isFinite(value) && value > 0 && !numbers.includes(value)) numbers.push(value)
          }
        }
        if (numbers.length === 0) {
          // No numbers at all: the answer may still end with a plain link list, which the
          // drawer can own instead of leaving raw links at the end of the reply.
          const links = harvestLinks(steps[steps.length - 1].body)
          if (links !== undefined) {
            const block = links[0].closest('p, ul, ol')
            if (block !== null && block.style.display !== 'none') block.style.display = 'none'
            if (block !== null) block.setAttribute('data-dpc-harvested', 'true')
            if (resolvedSources.size === 0) {
              links.forEach((anchorElement, position) => {
                const url = anchorElement.getAttribute('href') ?? ''
                const title = (anchorElement.textContent ?? '').trim()
                resolvedSources.set(position + 1, { index: position + 1, title: title === '' ? url : title, url })
              })
            }
          }
          continue
        }
        // The ledger is the exact answer; when the model never registered numbers, the
        // turn's own search results stand in, in the order they were cited.
        const resolved = new Map()
        for (let index = 0; index < numbers.length; index += 1) {
          const number = numbers[index]
          const found = ledger.find(item => item !== undefined && item.index === number)
          if (found !== undefined) {
            resolved.set(number, found)
            continue
          }
          const fallback = searched[index]
          if (fallback !== undefined) resolved.set(number, { index: number, title: fallback.title ?? fallback.url, url: fallback.url })
        }
        // Chips carry the link themselves, so a citation opens the source.
        for (const { body } of steps) {
          for (const chip of body.querySelectorAll('.dpc-cite')) {
            const value = Number(chip.dataset === undefined ? Number.NaN : chip.dataset.dpcCite)
            const target = resolved.get(value)
            if (target === undefined) continue
            if (chip.getAttribute('href') === target.url) continue
            chip.setAttribute('href', target.url)
            chip.setAttribute('target', '_blank')
            chip.setAttribute('rel', 'noopener noreferrer')
            chip.dataset.dpcUrl = target.url
            if (typeof target.title === 'string' && target.title !== '') chip.dataset.dpcTitle = target.title
            chip.removeAttribute('data-dpc-bare')
            chip.removeAttribute('data-dpc-pinned')
            chip.removeAttribute('data-dpc-shown')
            pinChip(chip, false, String(value))
            resolvedSources.set(value, { index: value, title: target.title === '' ? target.url : target.title, url: target.url })
          }
          // The list itself now lives in the side panel, not at the end of the answer.
          for (const stale of body.querySelectorAll('.dpc-sources')) stale.remove()
          hideSourceSection(body)
        }
      }
      linkEveryChip(ledger)
      const after = panelSources().map(item => item.index + ':' + item.url).join('|')
      if (after !== before) sourcesRevision.bump()
    }

    /**
     * Point every rendered chip at its ledger source.
     *
     * The transcript is not the only place an answer is drawn: the step summary repeats
     * its text, and a chip there must open the same article as the body (they used to
     * stay grey and dead). Resolving by number against the ledger is idempotent, so a
     * re-render simply re-links the new nodes.
     * @param {Array<{ index: number, title: string, url: string }>} ledger - known sources.
     */
    function linkEveryChip (ledger) {
      if (typeof document === 'undefined') return
      const byNumber = new Map()
      for (const item of ledger) {
        if (item !== undefined && typeof item.index === 'number' && typeof item.url === 'string') byNumber.set(item.index, item)
      }
      if (byNumber.size === 0) return
      for (const chip of document.querySelectorAll('.dpc-cite')) {
        if (chip.closest(THOUGHT_BODY) !== null) continue
        const value = Number(chip.dataset === undefined ? Number.NaN : chip.dataset.dpcCite)
        if (!Number.isFinite(value) || value <= 0) continue
        const target = byNumber.get(value)
        if (target === undefined) continue
        if (chip.getAttribute('href') !== target.url) {
          chip.setAttribute('href', target.url)
          chip.setAttribute('target', '_blank')
          chip.setAttribute('rel', 'noopener noreferrer')
          chip.dataset.dpcUrl = target.url
          chip.removeAttribute('data-dpc-bare')
          chip.removeAttribute('data-dpc-pinned')
          chip.removeAttribute('data-dpc-shown')
          pinChip(chip, false, String(value))
        }
        if (typeof target.title === 'string' && target.title !== '' && chip.dataset.dpcTitle !== target.title) {
          chip.dataset.dpcTitle = target.title
        }
        resolvedSources.set(value, { index: value, title: target.title === '' ? target.url : target.title, url: target.url })
      }
    }

    /**
     * Hide a source section the model wrote itself, so the fixed one is the only one.
     * @param {Element} body - the rendered answer.
     */
    function hideSourceSection (body) {
      const children = [...body.children]
      for (let index = 0; index < children.length; index += 1) {
        const child = children[index]
        const text = (child.textContent || '').trim()
        if (text === '' || text.length > 12) continue
        if (!SOURCE_HEADING.test(text.replace(/[：:。.]$/, ''))) continue
        if (!/^(H[1-6]|P|STRONG|DIV)$/.test(child.tagName)) continue
        for (let tail = index; tail < children.length; tail += 1) {
          const node = children[tail]
          if (node.classList !== undefined && node.classList.contains('dpc-sources')) continue
          node.style.display = 'none'
          node.setAttribute('data-dpc-hidden-source', 'true')
        }
        return
      }
    }

    /**
     * Build the fixed source section.
     * @param {Array<{ index: number, title: string, url: string }>} used - cited sources.
     * @returns {Element} the section.
     */
    function renderSourceSection (used) {
      const section = document.createElement('div')
      section.className = 'dpc-sources'
      const title = document.createElement('div')
      title.className = 'dpc-sources-title'
      title.textContent = '来源'
      section.appendChild(title)
      const list = document.createElement('div')
      list.className = 'dpc-sources-list'
      for (const entry of used) {
        const row = document.createElement('div')
        row.className = 'dpc-sources-row'
        const ordinal = document.createElement('span')
        ordinal.className = 'dpc-src-index'
        ordinal.textContent = entry.index + '.'
        row.appendChild(ordinal)
        row.appendChild(sourceIcon(entry.url))
        const link = document.createElement('a')
        link.className = 'dpc-src-title'
        link.setAttribute('href', entry.url)
        link.setAttribute('rel', 'noopener noreferrer')
        link.textContent = entry.title
        row.appendChild(link)
        list.appendChild(row)
      }
      section.appendChild(list)
      return section
    }

    /**
     * Keep a source run on separate lines.
     *
     * Answers sometimes write the citation list as one paragraph (`[10] [title](url)
     * [11] …`), which markdown renders as a single flowing block. A paragraph that
     * *starts* with a number marker and holds at least two marker+link pairs is that
     * list, so a line break is inserted before every entry after the first. Inline
     * citations inside prose never start a paragraph, so they are left alone.
     */
    function normalizeSourceRuns () {
      if (typeof document === 'undefined') return
      for (const block of document.querySelectorAll('p,li,blockquote,div')) {
        if (block.hasAttribute('data-dpc-source-run')) continue
        if (block.closest('.dpc-mode') !== null) continue
        if (block.closest(STREAMING_BODY) !== null) continue
        const text = (block.textContent || '').trim()
        // `[10] title` and `10. title` both start a source run; plain prose numbers
        // ("2026 年…") do not, because the bracket or the punctuation is required.
        if (!/^(\[\d{1,3}\]|\d{1,3}[.、,:：])/.test(text)) continue
        const links = [...block.querySelectorAll('a[href]')]
          .filter(link => !link.classList.contains('dpc-cite') && markerBefore(link) !== undefined)
        if (links.length < 2) continue
        block.setAttribute('data-dpc-source-run', 'true')
        for (const link of links.slice(1)) breakBeforeMarker(link)
      }
    }

    /**
     * Insert one line break in front of a link's `[n]` marker.
     * @param {Element} link - the source link.
     */
    function breakBeforeMarker (link) {
      let node = link.previousSibling
      for (let step = 0; step < 3 && node !== null; step += 1) {
        if (node.nodeType === 3) {
          const text = String(node.nodeValue || '')
          const match = /\[?\d{1,3}\]?\s*[.、,:：]?\s*$/.exec(text)
          if (match !== null) {
            const start = match.index
            const parent = node.parentNode
            if (parent === null) return
            const br = document.createElement('br')
            if (start === 0) {
              parent.insertBefore(br, node)
              return
            }
            const tail = node.splitText(start)
            parent.insertBefore(br, tail)
            return
          }
          if (text.trim() !== '') return
          node = node.previousSibling
          continue
        }
        return
      }
    }

    /**
     * Narrow the sidebar to the active mode.
     *
     * The host's session list is a flat virtualized tree of `data-row-key` rows
     * (workspace and session rows are siblings), and it exposes no filtering
     * seat, so this occupant renders one stylesheet: chat mode drops every
     * workspace row and every non-chat Session, code mode drops the chat
     * Workspace and its Sessions. Nothing in the host tree is mutated.
     * @param {object} ctx - client plugin context.
     * @returns {Function} React component rendering a style element.
     */
    function createSidebarFilter (ctx) {
      return function SidebarModeFilter (props) {
        const t = useTranslate(ctx)
        const [, setRevision] = React.useState(0)
        React.useEffect(() => modeStore.subscribe(() => setRevision(count => count + 1)), [])
        const mode = modeStore.mode()
        const info = useInfo()
        const listState = typeof props.useSessions === 'function' ? props.useSessions(snapshot => snapshot) : undefined
        const workspaceState = typeof props.useWorkspaces === 'function' ? props.useWorkspaces(snapshot => snapshot) : undefined

        const chatWorkspaceId = typeof info?.workspaceId === 'string' ? info.workspaceId : undefined
        const workspaceItems = workspaceState?.items ?? EMPTY_ITEMS
        const chatWorkspace = chatWorkspaceId === undefined
          ? undefined
          : workspaceItems.find(item => item !== undefined && item.workspaceId === chatWorkspaceId)
        const chatSessions = new Set(chatWorkspace?.sessionIds ?? [])
        const rules = []
        /** @param {string} selector - row selector to hide. */
        const hide = (selector) => { rules.push(selector + '{display:none !important}') }
        const sessionRow = (id) => `[data-row-key="session:${id}"]`

        if (mode === 'chat' && chatWorkspaceId === undefined) {
          // The Host has not reported the chat Workspace yet (fresh start); leave the
          // sidebar alone rather than hiding every row.
        } else if (mode === 'chat') {
          hide('[data-row-key^="workspace:"]')
          // Only the chat Workspace's own overflow row matters here; the others belong
          // to hidden workspaces. The chat one is expanded by the effect below, so it
          // stays hidden too.
          for (const item of workspaceItems) {
            if (item === undefined || item.workspaceId === chatWorkspaceId) continue
            hide(`[data-row-key="overflow:${item.workspaceId}"]`)
          }
          hide(`[data-row-key="overflow:${chatWorkspaceId}"]`)
          // The section header keeps its shape but names the list and offers a new
          // conversation instead of a new workspace. The host header is private
          // too, so the text and the glyph are swapped by the same stylesheet.
          // Swap the row label without touching its metrics: the original text keeps the
          // host's line box (and therefore its vertical centering) and is pushed out of
          // view instead of being collapsed with font-size:0, which shifted the new
          // text a few pixels against the row's buttons.
          // The row label keeps the host's own box and line metrics (so it stays centred
          // with the buttons); only its glyphs are made transparent and the replacement
          // text is drawn inside that same box.
          rules.push('[data-sidebar-workspace-header] [class*="sectionLabel"]{position:relative !important;color:transparent !important}')
          rules.push(
            '[data-sidebar-workspace-header] [class*="sectionLabel"]::after'
            + "{content:'" + t('sidebarTitle') + "';position:absolute;left:0;top:0;height:100%;display:flex;align-items:center;white-space:nowrap;font:inherit;line-height:20px;color:var(--dsw-alias-label-tertiary,rgb(173,178,184))}",
          )
          // The header keeps the host's own icon, so chat mode and code mode look the same;
          // only its label and its action differ.
          // Without the workspace level there is no indentation to carry, so the
          // rows give up the depth padding and the leading status cell and line up
          // with the New-session row above them.
          rules.push('[data-row-key^="session:"]{padding-left:8px !important}')
          rules.push('[data-row-key^="session:"] [class*="slot"]{display:none !important}')
          for (const id of listState?.ids ?? EMPTY_IDS) {
            if (!chatSessions.has(id)) hide(sessionRow(id))
          }
          // The composer loses the two controls that only mean something for code
          // work: the sandbox/permission preset and the third-party mode selector.
          hide('[data-slot="conversation.input.permission"]')
          hide('[data-omo-mode-root]')
          // A new chat has no workspace or preset to pick: it always starts in the
          // chat Workspace under the chat preset, so the hero's picker row goes.
          hide('[class*="heroWorkspaceRow"]')
          hide('[data-slot="conversation.hero.agentPreset"]')
        } else if (chatWorkspaceId !== undefined) {
          hide(`[data-row-key="workspace:${chatWorkspaceId}"]`)
          hide(`[data-row-key="overflow:${chatWorkspaceId}"]`)
          for (const id of chatSessions) hide(sessionRow(id))
        }

        React.useEffect(() => {
          if (typeof MutationObserver !== 'function') return undefined
          let frame = 0
          let timer = 0
          const schedule = () => {
            // Repairing bare `[n]` rewrites text nodes, so it waits for the transcript
            // to settle instead of racing a streaming answer.
            if (timer !== 0) window.clearTimeout(timer)
            timer = window.setTimeout(() => {
              timer = 0
              // Every pass is isolated: a transcript shape one of them cannot handle
              // must not stop the rest, or a single throw leaves the answer without
              // chips, the 来源 button without a count and the drawer empty for good.
              // Normalise first: the bare pass replaces the `[n]` markers with chips,
              // after which the run can no longer be recognised.
              try {
                normalizeSourceRuns()
                const listed = sourceEntries()
                formatSourceEntries(listed)
                const entries = sourceEntries()
                stampCitations(entries)
                stampBareCitations(entries)
              } catch (error) {
                /* one malformed block must not stop the pass */
              }
              try { syncSourcesButton() } catch (error) { /* keep the listener alive */ }
              try {
                const current = modeStore.probe
                if (current !== undefined && current.sessionId !== undefined) refreshLedger(current.sessionId)
              } catch (error) { /* the ledger is best effort */ }
              try { applySourceSections() } catch (error) { /* the chips keep their links */ }
              try { linkEveryChip(ledgerCache.sources) } catch (error) { /* the ledger may be empty */ }
            }, 400)
            if (frame !== 0) return
            frame = requestAnimationFrame(() => {
              frame = 0
              stampCitations(sourceEntries())
            })
          }
          const observer = new MutationObserver(schedule)
          observer.observe(document.body, { childList: true, subtree: true })
          normalizeSourceRuns()
          syncSourcesButton()
          stampCitations(sourceEntries())
          // A transcript that mounts without further mutations (opening an old
          // conversation) still needs one bare-citation pass.
          schedule()
          return () => {
            observer.disconnect()
            if (frame !== 0) cancelAnimationFrame(frame)
            if (timer !== 0) window.clearTimeout(timer)
          }
        }, [])

        // Hovering a citation chip opens its source card; leaving both closes it.
        React.useEffect(() => {
          const show = (event) => {
            const node = event.target instanceof Element ? event.target.closest('.dpc-cite') : null
            if (node === null) return
            const url = node.getAttribute('href') ?? node.dataset.dpcUrl ?? ''
            if (url === '') return
            const rect = node.getBoundingClientRect()
            cancelCitationHide()
            citationHover.publish({
              url,
              title: node.dataset.dpcTitle ?? '',
              rect: { left: rect.left, top: rect.top },
            })
          }
          const hide = (event) => {
            const node = event.target instanceof Element ? event.target.closest('.dpc-cite') : null
            if (node === null) return
            scheduleCitationHide()
          }
          document.addEventListener('mouseover', show)
          document.addEventListener('mouseout', hide)
          document.addEventListener('focusin', show)
          document.addEventListener('focusout', hide)
          return () => {
            document.removeEventListener('mouseover', show)
            document.removeEventListener('mouseout', hide)
            document.removeEventListener('focusin', show)
            document.removeEventListener('focusout', hide)
            cancelCitationHide()
          }
        }, [])

        // The host caps each workspace's list behind an "expand the rest" button. Chat
        // mode is the whole conversation list, so press it once when it is collapsed;
        // `aria-expanded` keeps this from toggling it back and forth.
        React.useEffect(() => {
          if (mode !== 'chat' || chatWorkspaceId === undefined) return undefined
          // The workspace row itself is the collapse toggle; in chat mode it is hidden,
          // so keep it expanded for as long as chat mode lasts. A mutation watcher runs
          // it again whenever the host re-renders the tree.
          const expand = () => {
            if (modeStore.mode() !== 'chat') return
            const workspace = document.querySelector('[data-row-key="workspace:' + chatWorkspaceId + '"]')
            if (workspace !== null && workspace.getAttribute('aria-expanded') === 'false') workspace.click()
            const row = document.querySelector('[data-row-key="overflow:' + chatWorkspaceId + '"]')
            if (row !== null && row.getAttribute('aria-expanded') !== 'true') row.click()
          }
          expand()
          if (typeof MutationObserver !== 'function') return undefined
          const observer = new MutationObserver(() => expand())
          observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded'] })
          return () => observer.disconnect()
        })

        // A sidebar that was collapsed when the list was measured keeps a stale height and
        // shows only a handful of rows until something forces a re-measure (clicking a row
        // does). Nudge the layout whenever the sidebar comes back.
        React.useEffect(() => {
          if (mode !== 'chat') return undefined
          const sidebar = document.querySelector('[data-sidebar-toggle]')
          if (sidebar === null || typeof ResizeObserver !== 'function') return undefined
          let wasNarrow = sidebar.getBoundingClientRect().width < 200
          let frame = 0
          const observer = new ResizeObserver(() => {
            const narrow = sidebar.getBoundingClientRect().width < 200
            if (narrow === wasNarrow) return
            wasNarrow = narrow
            if (narrow) return
            if (frame !== 0) return
            frame = window.setTimeout(() => {
              frame = 0
              window.dispatchEvent(new Event('resize'))
            }, 60)
          })
          observer.observe(sidebar)
          return () => {
            observer.disconnect()
            if (frame !== 0) window.clearTimeout(frame)
          }
        })

        const workspaceRef = React.useRef(EMPTY_ITEMS)
        workspaceRef.current = workspaceState?.items ?? EMPTY_ITEMS

        // Chat mode turns the header's add-workspace control into "new chat": the
        // glyph is swapped by the stylesheet above, the label here, and the click
        // is captured before the host's directory picker opens.
        React.useEffect(() => {
          const handler = (event) => {
            if (modeStore.mode() !== 'chat') return
            const node = event.target instanceof Element ? event.target : null
            const button = node === null ? null : node.closest('button')
            if (button === null || button.querySelector('[data-icon="' + ADD_WORKSPACE_ICON + '"]') === null) return
            if (button.closest('[data-sidebar-workspace-header]') === null) return
            event.preventDefault()
            event.stopPropagation()
            void openChatSession(ctx, workspaceRef.current)
          }
          document.addEventListener('click', handler, true)
          return () => document.removeEventListener('click', handler, true)
        }, [])

        React.useEffect(() => {
          const button = findAddWorkspaceButton()
          if (button === undefined) return
          if (button.dataset.dpcLabel === undefined) {
            button.dataset.dpcLabel = button.getAttribute('aria-label') ?? ''
            button.dataset.dpcTitle = button.getAttribute('title') ?? ''
          }
          const chatMode = mode === 'chat'
          const label = chatMode ? t('newChat') : button.dataset.dpcLabel
          button.setAttribute('aria-label', label)
          if (button.dataset.dpcTitle === '' && !chatMode) button.removeAttribute('title')
          else button.setAttribute('title', chatMode ? label : button.dataset.dpcTitle)
        })

        // Citation markers render like the web chat: a small raised index badge
        // instead of an inline link with a glyph. The link itself is untouched, so
        // it still opens the source; only its text is replaced by the badge.
        rules.push(...CITATION_CSS)

        return h('style', { 'data-dsh-plugin-chat': 'sidebar-filter' }, rules.join('\n'))
      }
    }

    /** Styles for a citation hover card. */
    const CITE_CARD_CSS = [
      '.dpc-cite-card{box-sizing:border-box;display:flex;flex-direction:column;gap:6px;padding:12px 14px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:12px;background:var(--dsw-alias-bg-overlay);box-shadow:0 8px 24px rgba(15,17,21,.18);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}',
      '.dpc-cite-card-head{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}',
      '.dpc-cite-card-badge{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:9px;font-weight:700}',
      '.dpc-cite-card-site{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dpc-cite-card-title{font-size:13px;line-height:19px;font-weight:600;color:var(--dsw-alias-label-primary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.dpc-cite-card-snippet{color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.dpc-cite-card-link{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '@media (hover:hover){.dpc-cite-card-link:hover{color:var(--dsw-alias-brand-primary)}}',
    ].join('')

    /**
     * Build the citation hover card: the source title and snippet the answer cited,
     * read from the session's own web tool results.
     * @param {object} ctx - client plugin context.
     * @returns {Function} React component rendering a floating card or nothing.
     */
    function createCitationCard (ctx) {
      return function CitationCard () {
        const [, setRevision] = React.useState(0)
        React.useEffect(() => citationHover.subscribe(() => setRevision(count => count + 1)), [])
        const hover = citationHover.value
        if (hover === undefined) return null
        const content = describeSource(hover.url, hover.title)
        const width = 360
        const left = Math.max(8, Math.min(hover.rect.left, window.innerWidth - width - 12))
        const style = {
          position: 'fixed',
          left,
          bottom: Math.max(8, window.innerHeight - hover.rect.top + 8),
          width,
          zIndex: 70,
        }
        return h('div', {
          className: 'dpc-cite-card',
          style,
          role: 'tooltip',
          onMouseEnter: cancelCitationHide,
          onMouseLeave: scheduleCitationHide,
        },
        h('style', null, CITE_CARD_CSS),
        h('div', { className: 'dpc-cite-card-head' },
          h('span', { className: 'dpc-cite-card-badge' }, content.site.slice(0, 1).toUpperCase()),
          h('span', { className: 'dpc-cite-card-site' }, content.site)),
        h('div', { className: 'dpc-cite-card-title' }, content.title),
        content.snippet === '' ? null : h('div', { className: 'dpc-cite-card-snippet' }, content.snippet),
        h('a', {
          className: 'dpc-cite-card-link',
          href: hover.url,
          target: '_blank',
          rel: 'noopener noreferrer',
        }, hover.url))
      }
    }

    /**
     * Build the chat-mode settings page.
     * @param {object} ctx - client plugin context.
     * @returns {Function} React component.
     */
    function createSettings (ctx) {
      /**
       * @param {object} props - settings section owner props.
       * @returns {object} React element.
       */
      return function ChatSettings (props) {
        const t = useTranslate(ctx)
        const [info, setInfo] = React.useState(infoCache.value)
        const [draft, setDraft] = React.useState('')
        const [status, setStatus] = React.useState('idle')
        const [error, setError] = React.useState('')

        React.useEffect(() => {
          let live = true
          loadInfo(true).then(value => {
            if (!live) return
            setInfo(value)
            setDraft(typeof value.systemPrompt === 'string' ? value.systemPrompt : '')
          }, failure => {
            if (live) setError(messageOf(failure))
          })
          return () => { live = false }
        }, [])

        const max = typeof info?.maxPromptChars === 'number' ? info.maxPromptChars : 20000
        const saving = status === 'saving'
        const empty = draft.trim() === ''
        const tooLong = draft.length > max
        const storagePath = typeof info?.storagePath === 'string' ? info.storagePath : '—'

        const save = async () => {
          if (saving || empty || tooLong) return
          setStatus('saving')
          setError('')
          try {
            const response = await fetch(PROMPT_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ systemPrompt: draft }),
            })
            const payload = await response.json().catch(() => undefined)
            if (payload === undefined || payload.ok !== true) throw new Error(reasonText(t, payload?.reason))
            const saved = typeof payload.systemPrompt === 'string' ? payload.systemPrompt : draft.trim()
            setDraft(saved)
            setInfo(current => ({ ...(current === undefined ? {} : current), systemPrompt: saved }))
            infoCache.value = infoCache.value === undefined ? infoCache.value : { ...infoCache.value, systemPrompt: saved }
            setStatus('saved')
          } catch (failure) {
            setStatus('idle')
            setError(messageOf(failure))
          }
        }

        const reset = () => {
          const fallback = typeof info?.defaultPrompt === 'string' ? info.defaultPrompt : ''
          setDraft(fallback)
          setStatus('idle')
          setError('')
        }

        return h('section', { className: 'dpc-page' },
          h('style', null, SETTINGS_CSS),
          h('header', { className: 'dpc-head' },
            h('div', { className: 'dpc-head-main' },
              h('h2', { className: 'dpc-title' }, t('sectionTitle')),
              h('p', { className: 'dpc-sub' }, t('sectionSubtitle'))),
            h('button', {
              type: 'button',
              className: 'dpc-btn',
              onClick: () => {
                setError('')
                setStatus('idle')
                void loadInfo(true).then(value => {
                  setInfo(value)
                  setDraft(typeof value.systemPrompt === 'string' ? value.systemPrompt : '')
                }, failure => setError(messageOf(failure)))
              },
            }, t('reload'))),

          h('div', { className: 'dpc-card' },
            h('label', { className: 'dpc-label', htmlFor: 'dpc-prompt' }, t('promptLabel')),
            h('p', { className: 'dpc-hint' }, t('promptHint')),
            h('textarea', {
              id: 'dpc-prompt',
              className: 'dpc-textarea',
              value: draft,
              spellCheck: false,
              disabled: saving,
              onChange: (event) => {
                setDraft(event.target.value)
                setStatus('idle')
              },
            }),
            h('div', { className: 'dpc-row' },
              h('button', {
                type: 'button',
                className: 'dpc-btn',
                'data-primary': 'true',
                disabled: saving || empty || tooLong,
                onClick: () => { void save() },
              }, saving ? t('saving') : t('save')),
              h('button', {
                type: 'button',
                className: 'dpc-btn',
                disabled: saving,
                onClick: reset,
              }, t('reset')),
              h('span', { className: 'dpc-count' }, draft.length + ' / ' + max + ' ' + t('charCount'))),
            status === 'saved' && error === '' ? h('div', { className: 'dpc-status' }, t('saved')) : null,
            error === '' ? null : h('div', { className: 'dpc-fail', role: 'alert' }, error)),

          h('div', { className: 'dpc-card dpc-meta' },
            h('div', { className: 'dpc-meta-row' },
              h('span', { className: 'dpc-meta-key' }, t('workspaceRow')),
              h('span', { className: 'dpc-meta-value', 'data-mono': 'true' }, info?.workspacePath ?? '—')),
            h('div', { className: 'dpc-meta-row' },
              h('span', { className: 'dpc-meta-key' }, t('presetRow')),
              h('span', { className: 'dpc-meta-value', 'data-mono': 'true' }, info?.preset ?? CHAT_PRESET)),
            h('div', { className: 'dpc-meta-row' },
              h('span', { className: 'dpc-meta-key' }, t('storageRow')),
              h('span', { className: 'dpc-meta-value', 'data-mono': 'true' }, storagePath))))
      }
    }

    return {
      // `workspaces` creates the chat Workspace record when the Host row has
      // not reached this browser yet; `uiWorkspace` opens the Sessions.
      inject: ['slots', 'locale'],
      apply (ctx) {
        ctx.effect(() => ctx.locale.register('dsh-plugin-chat', { en, zh }), 'dsh-plugin-chat: dictionaries')

        // The conversation header's leading seat. The host does not expose the
        // sidebar's own window-chrome strip (the row the collapse control sits
        // in) to plugins: the strip is host-private, the brand cells clip their
        // children to a 24px box, and both frame columns clip overflow. This seat
        // is the closest supported cell — on the collapse control's row, against
        // the sidebar edge.
        const ModeSwitch = createModeSwitch(ctx)
        const Overlay = props => h(ModeSwitch, props)
        // The header cell only reserves the space the floating switch occupies when
        // the sidebar row is unavailable, keeping the Session title clear of it.
        const HeaderSpacer = () => {
          const placement = useChrome()
          if (placement.placement !== 'header') return null
          return h('span', { 'aria-hidden': 'true', style: { display: 'inline-block', width: '55px', height: '26px', margin: '0 10px 0 2px' } })
        }
        ctx.slots.inject('conversation.header.leading', () => ctx.slots.register({
          name: 'conversation.header.leading',
        }, HeaderSpacer))
        const CitationCard = createCitationCard(ctx)
        // Mode-scoped sidebar: chat mode shows only chat Sessions, code mode
        // hides the chat Workspace entirely.
        const SidebarFilter = createSidebarFilter(ctx)

        // Frame-level layer: unclipped, so the switch can sit over the sidebar's
        // own chrome strip beside the collapse control. All three occupants share
        // ONE injection: a second `ctx.slots.inject` on the same slot key replaces
        // the first, which silently dropped the switch (and the card) before.
        const SourcesDrawer = createSourcesDrawer()
        ctx.slots.inject('shell.overlay', function* () {
          yield ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-plugin-chat-switch',
            order: 5,
          }, Overlay)
          yield ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-plugin-chat-sources-drawer',
            order: 9,
          }, SourcesDrawer)
          yield ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-plugin-chat-sidebar-filter',
            order: 6,
          }, SidebarFilter)
          yield ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-plugin-chat-citation-card',
            order: 7,
          }, CitationCard)
        })

        const ModeProbe = createModeProbe(ctx)
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'dsh-plugin-chat-mode',
          order: -1000,
          label: '',
        }, ModeProbe))

        const Settings = createSettings(ctx)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'dsh-plugin-chat',
          order: 94,
          label: () => ctx.locale.bind('dsh-plugin-chat')('sectionTitle'),
        }, Settings))
      },
    }
  },
})

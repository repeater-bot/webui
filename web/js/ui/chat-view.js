/*
 * Chat 消息视图（Chat 页与 Context 页共用）
 * - ContentUnit / message 的归一化
 * - 消息气泡渲染：role + reasoning 折叠 + markdown 正文 + 工具调用卡片（参数/结果折叠）
 * - messagesFromContext()：把 Context 的原始条目转成气泡列表，并把 tool 响应折叠进对应调用
 *
 * 依赖：RPT.dom
 */

(function () {
  'use strict'

  const { div, span } = RPT.dom

  /* ---------- 归一化 ---------- */

  function stringifyContent(content) {
    if (typeof content === 'string') return content
    if (content == null) return ''

    if (Array.isArray(content)) {
      /* 纯字符串数组（工具响应的常见形态）：直接换行拼接 */
      if (content.every((x) => typeof x === 'string')) return content.join('\n')

      /* ContentBlock 数组：文本块取 text，其它块标注类型 */
      if (content.every((x) => x && typeof x === 'object' && 'type' in x)) {
        return content.map((b) => (b.type === 'text' ? (b.text || '') : `[${b.type}]`)).join('\n')
      }
    }

    try { return JSON.stringify(content, null, 2) } catch { return String(content) }
  }

  /*
   * 工具调用统一成 { id, type, name, arguments }
   * - 流式 Delta：{ id, type, name, arguments, index }（扁平）
   * - ContentUnit：{ id, type, function: { name, arguments } }（嵌套）
   */
  function normalizeToolCall(raw) {
    const src = raw || {}
    const fn = src.function || src
    let args = fn.arguments
    if (args !== null && args !== undefined && typeof args !== 'string') {
      try { args = JSON.stringify(args) } catch { args = String(args) }
    }
    return {
      id: src.id || '',
      type: src.type || 'function',
      name: fn.name || '',
      arguments: args || '',
    }
  }

  function normalizeToolCalls(list) {
    if (!Array.isArray(list)) return []
    return list.map((raw) => {
      const call = normalizeToolCall(raw)
      /* 保留挂上去的工具结果（renderToolCalls 用归一化后的对象） */
      if (raw && raw.result) call.result = raw.result
      return call
    })
  }

  /* 参数尽量格式化：能解析成 JSON 就缩进，不能就原样 */
  function prettyArgs(text) {
    if (!text) return ''
    try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text }
  }

  /*
   * ContentUnit 判定：
   * - 一定带 role
   * - 不带 Delta 专属字段（id / model / token_usage）
   */
  function isContentUnit(chunk) {
    if (!chunk || typeof chunk !== 'object' || !chunk.role) return false
    return !('id' in chunk) && !('model' in chunk) && !('token_usage' in chunk)
  }

  /* Context 原始条目 → 气泡消息 */
  function toMessage(unit, index) {
    const src = unit || {}
    return {
      role: src.role,
      roleName: src.role_name,
      content: stringifyContent(src.content),
      reasoning: typeof src.reasoning_content === 'string' ? src.reasoning_content : '',
      toolCalls: normalizeToolCalls(src.tool_calls),
      toolCallId: src.tool_call_id || '',
      index,
    }
  }

  /*
   * 把一段 Context（ContentUnit 数组）转成气泡消息：
   * tool 响应按 tool_call_id 折进对应调用（renderToolCalls 渲染成折叠结果），
   * 找不到对应调用的 tool 条目仍保留为独立气泡。
   */
  function messagesFromContext(units, opts) {
    opts = opts || {}
    const list = Array.isArray(units) ? units : []
    const messages = []
    const callById = {}

    for (let i = 0; i < list.length; i++) {
      const msg = toMessage(list[i], i)
      for (const call of msg.toolCalls) {
        if (call.id) callById[call.id] = call
      }
      messages.push(msg)
    }

    if (opts.foldTools === false) return messages

    const kept = []
    for (const msg of messages) {
      if (msg.role === 'tool' && msg.toolCallId) {
        const call = callById[msg.toolCallId]
        if (call) {
          call.result = {
            content: msg.content,
            reasoning: msg.reasoning,
            index: msg.index,
          }
          continue
        }
      }
      kept.push(msg)
    }

    return kept
  }

  /* ---------- 渲染 ---------- */

  function renderMarkdown(text) {
    if (!text) return null
    if (window.marked && typeof window.marked.parse === 'function') {
      try { return window.marked.parse(text) } catch { /* fall through */ }
    }
    return null
  }

  function renderReasoning(unit) {
    if (!unit.reasoning) return null
    const box = div({ class: 'chat-reasoning' })
    const head = div({ class: 'chat-reasoning-head' }, [
      `思考过程（${unit.reasoning.length} 字）`,
    ])
    const body = div({ class: 'chat-reasoning-body' }, [unit.reasoning])

    head.addEventListener('click', () => box.classList.toggle('open'))
    box.appendChild(head)
    box.appendChild(body)
    return box
  }

  function renderToolCalls(unit, opts) {
    opts = opts || {}
    const calls = normalizeToolCalls(unit.toolCalls)
    if (calls.length === 0) return null

    const wrap = div({ class: 'chat-tools' })

    for (const tc of calls) {
      const args = prettyArgs(tc.arguments)

      const head = div({ class: 'chat-tool-head' }, [
        span({ class: 'chat-tool-badge' }, ['工具调用']),
        span({ class: 'chat-tool-name' }, [tc.name || '(unknown)']),
        tc.id ? span({ class: 'chat-tool-id', title: tc.id }, [tc.id]) : null,
        tc.result ? span({ class: 'chat-tool-ok' }, ['已返回']) : null,
      ])

      /* 参数也折叠，卡片默认只占一行标题 */
      const argsBox = RPT.dom.el('details', { class: 'chat-tool-args-box' }, [
        RPT.dom.el('summary', {}, [`参数${args ? ` · ${args.length} 字` : '（无）'}`]),
        RPT.dom.el('pre', { class: 'chat-tool-args' }, [args || '（无参数）']),
      ])

      const children = [head, argsBox]

      /* 对应的工具结果：折叠在这条调用下面，不单独占一个气泡 */
      if (tc.result) {
        const content = String(tc.result.content == null ? '' : tc.result.content)
        const summaryChildren = [`结果${content ? ` · ${content.length} 字` : ''}`]

        if (opts.onOpenResult && tc.result.index != null) {
          summaryChildren.push(span({
            class: 'chat-link',
            title: '查看这条工具响应的全部字段',
            onClick: (e) => {
              e.preventDefault()
              e.stopPropagation()
              opts.onOpenResult(tc.result.index)
            },
          }, ['详情']))
        }

        children.push(RPT.dom.el('details', { class: 'chat-tool-result' }, [
          RPT.dom.el('summary', {}, summaryChildren),
          RPT.dom.el('pre', { class: 'chat-tool-result-body' }, [content || '（空）']),
        ]))
      }

      wrap.appendChild(div({ class: 'chat-tool' }, children))
    }

    return wrap
  }

  function renderMessage(unit, opts) {
    opts = opts || {}
    const msg = div({ class: ['chat-msg', unit.role] })
    if (opts.onClick) msg.classList.add('is-clickable')

    const head = div({ class: 'chat-msg-head' }, [
      span({ class: ['chat-msg-role', unit.role] }, [unit.role]),
      unit.roleName ? span({}, [unit.roleName]) : null,
      unit.history ? span({ class: 'chat-msg-tag is-history' }, ['历史']) : null,
      unit.toolCallId ? span({ class: 'chat-msg-tag', title: 'tool_call_id' }, [unit.toolCallId]) : null,
      unit.streaming ? span({ class: 'text-accent' }, [span({ class: 'status-dot is-live' }), '生成中']) : null,
      opts.index != null ? span({ class: 'chat-msg-index' }, [`#${opts.index}`]) : null,
    ])
    msg.appendChild(head)

    const reasoning = renderReasoning(unit)
    if (reasoning) msg.appendChild(reasoning)

    /* 正文只放 content：工具调用单独成块，不混进正文 */
    if (unit.content) {
      const body = div({ class: 'chat-msg-body' })
      if (unit.role === 'assistant') {
        const html = renderMarkdown(unit.content)
        if (html !== null) {
          body.classList.add('chat-markdown')
          body.innerHTML = html
        } else {
          body.textContent = unit.content
        }
      } else {
        body.textContent = unit.content
      }
      msg.appendChild(body)
    }

    const tools = renderToolCalls(unit, opts)
    if (tools) msg.appendChild(tools)

    /* 整条消息可点击（Context 页用来打开详情），但不要抢折叠区的点击 */
    if (opts.onClick) {
      msg.addEventListener('click', (e) => {
        const target = e.target
        if (target && target.closest && target.closest('.chat-tools, .chat-reasoning, .chat-link')) return
        opts.onClick(e, unit)
      })
    }

    return msg
  }

  function renderTranscript(container, messages, opts) {
    opts = opts || {}
    container.innerHTML = ''
    const list = Array.isArray(messages) ? messages : []

    if (list.length === 0) {
      container.appendChild(div({ class: 'empty' }, [opts.emptyText || '暂无消息']))
      return
    }

    for (const unit of list) {
      container.appendChild(renderMessage(unit, Object.assign({}, opts, {
        index: unit.index != null ? unit.index : null,
      })))
    }

    container.scrollTop = container.scrollHeight
  }

  RPT.chatView = {
    stringifyContent,
    normalizeToolCall,
    normalizeToolCalls,
    prettyArgs,
    isContentUnit,
    toMessage,
    messagesFromContext,
    renderMarkdown,
    renderReasoning,
    renderToolCalls,
    renderMessage,
    renderTranscript,
  }
})()

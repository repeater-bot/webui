/*
 * SQLite 数据库管理页
 * - 列出 DataServer 当前已打开的数据库（GET /data_server/sqlite/list）
 * - 新建（POST /create）/ 打开（POST /open）/ 关闭（DELETE /{id}）
 * - 每行可以跳到工作区的 SQL 控制台（/web/workspace.html?sqlite=<id>&path=<path>）
 *
 * 注意：这里的 path 是 DataServer 所在机器上的真实文件系统路径；
 * 工作区是虚拟文件系统，两者不互通。
 */

(function () {
  'use strict'

  const { div, span, button, input } = RPT.dom

  const state = {
    sessions: [],
    loading: false,
    error: '',
  }

  /* ---------- 工具 ---------- */

  function shortId(id) {
    return String(id || '').slice(0, 8)
  }

  function formatOpenedAt(value) {
    if (!value) return '—'
    const d = new Date(value)
    if (Number.isNaN(d.getTime())) return String(value)
    const pad = (n) => String(n).padStart(2, '0')
    return (
      d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
    )
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => RPT.notify.toast('已复制', 'success'))
        .catch(() => RPT.notify.toast('复制失败', 'danger'))
      return
    }
    RPT.notify.toast('当前浏览器不支持剪贴板', 'warning')
  }

  /* ---------- 数据 ---------- */

  async function loadSessions() {
    state.loading = true
    state.error = ''
    render()

    try {
      const list = await RPT.apiSqlite.list()
      state.sessions = Array.isArray(list) ? list : []
    } catch (e) {
      state.sessions = []
      state.error = e && e.message ? e.message : String(e)
    } finally {
      state.loading = false
      render()
    }
  }

  async function doCreate(pathInput) {
    const path = pathInput.value.trim()
    if (!path) { RPT.notify.toast('请填写数据库路径', 'warning'); return }

    try {
      const res = await RPT.apiSqlite.create(path)
      pathInput.value = ''
      RPT.notify.toast(`已创建 ${res.path}`, 'success', 4000)
      await loadSessions()
    } catch (e) {
      RPT.notify.error(e)
    }
  }

  async function doOpen(pathInput) {
    const path = pathInput.value.trim()
    if (!path) { RPT.notify.toast('请填写数据库路径', 'warning'); return }

    try {
      const res = await RPT.apiSqlite.open(path)
      pathInput.value = ''
      RPT.notify.toast(`已打开 ${res.path}`, 'success', 4000)
      await loadSessions()
    } catch (e) {
      RPT.notify.error(e)
    }
  }

  async function closeSession(session) {
    const ok = await RPT.notify.confirm(`关闭数据库「${session.path}」？`)
    if (!ok) return

    try {
      await RPT.apiSqlite.close(session.id)
      RPT.notify.toast('已关闭', 'success')
      await loadSessions()
    } catch (e) {
      RPT.notify.error(e)
    }
  }

  async function closeAll() {
    if (state.sessions.length === 0) return
    const ok = await RPT.notify.confirm(`关闭全部 ${state.sessions.length} 个数据库会话？`)
    if (!ok) return

    let failed = 0
    for (const session of state.sessions) {
      try {
        await RPT.apiSqlite.close(session.id)
      } catch {
        failed++
      }
    }
    if (failed > 0) RPT.notify.toast(`${failed} 个会话关闭失败`, 'warning', 4000)
    else RPT.notify.toast('已全部关闭', 'success')
    await loadSessions()
  }

  function openConsole(session) {
    const url = '/web/workspace.html?sqlite=' + encodeURIComponent(session.id) +
      '&path=' + encodeURIComponent(session.path)
    window.open(url, '_blank', 'noopener')
  }

  /* ---------- 渲染 ---------- */

  function renderToolbar() {
    const pathInput = input({
      class: 'input sqlite-path-input',
      placeholder: '工作区虚拟路径，例如 data/demo.db',
    })

    pathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doOpen(pathInput)
    })

    return div({ class: 'sqlite-toolbar tile' }, [
      div({ class: 'sqlite-toolbar-row' }, [
        pathInput,
        button({ class: 'btn btn-sm btn-primary', onClick: () => doCreate(pathInput) }, ['新建']),
        button({ class: 'btn btn-sm', onClick: () => doOpen(pathInput) }, ['打开']),
        button({ class: 'btn btn-sm', onClick: loadSessions }, ['刷新']),
        button({
          class: 'btn btn-sm btn-danger',
          disabled: state.sessions.length === 0,
          onClick: closeAll,
        }, ['全部关闭']),
      ]),
      div({ class: 'form-hint sqlite-hint' }, [
        '路径是工作区虚拟路径（如 data/demo.db，可带子目录），不能填绝对路径；' +
        '新建会自动补齐目录，并出现在工作区文件树里；打开要求文件是合法的 SQLite 数据库。',
      ]),
    ])
  }

  function renderRow(session) {
    return div({ class: 'sqlite-row' }, [
      div({ class: 'sqlite-row-main' }, [
        span({ class: 'sqlite-row-path', title: session.path }, [session.path]),
        div({ class: 'sqlite-row-meta text-dim text-xs' }, [
          span({ class: 'sqlite-row-id', title: '会话 ID' }, [`#${shortId(session.id)}`]),
          span({}, ['打开于 ' + formatOpenedAt(session.opened_at)]),
        ]),
      ]),
      div({ class: 'sqlite-row-actions' }, [
        button({ class: 'btn btn-sm', title: '复制完整路径', onClick: () => copyText(session.path) }, ['复制路径']),
        button({ class: 'btn btn-sm', onClick: () => openConsole(session) }, ['SQL 控制台']),
        button({ class: 'btn btn-sm btn-danger', onClick: () => closeSession(session) }, ['关闭']),
      ]),
    ])
  }

  function renderList() {
    if (state.loading) return div({ class: 'empty' }, ['加载中…'])
    if (state.error) {
      return div({ class: 'sqlite-error' }, [
        div({ class: 'sqlite-error-title' }, ['读取数据库列表失败']),
        div({ class: 'mono' }, [state.error]),
        button({ class: 'btn btn-sm', onClick: loadSessions }, ['重试']),
      ])
    }
    if (state.sessions.length === 0) {
      return div({ class: 'empty' }, ['还没有打开的数据库，先在上面的输入框里新建或打开一个'])
    }

    return div({ class: 'sqlite-list tile' }, state.sessions.map(renderRow))
  }

  function render() {
    document.querySelectorAll('.main').forEach((n) => n.remove())

    const header = div({ class: 'page-header' }, [
      div({ class: 'page-title' }, ['SQLite 数据库']),
      div({ class: 'page-subtitle' }, [
        `由 DataServer 托管 · 当前 ${state.sessions.length} 个会话`,
      ]),
    ])

    const main = div({ class: 'main sqlite-main' }, [
      header,
      renderToolbar(),
      renderList(),
    ])

    document.body.appendChild(main)
  }

  document.addEventListener('DOMContentLoaded', () => {
    RPT.layout.mount('/web/sqlite.html')
    loadSessions()
  })
})()

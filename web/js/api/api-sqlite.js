/*
 * SQLite 端点（后端 DataServer 代理）
 * base: /data_server/sqlite
 *
 * 注意：path 是 DataServer 所在机器上的**真实文件系统路径**，
 * 不是工作区的虚拟路径（工作区是虚拟文件系统，没有真实路径）。
 */

(function () {
  'use strict'

  const base = '/data_server/sqlite'

  RPT.apiSqlite = {
    /* 新建数据库（父目录必须存在；文件已存在时 409） */
    create: (path) => RPT.api.post(`${base}/create`, { path }),

    /* 打开已有数据库（不存在 404；不是 SQLite 文件 400） */
    open: (path) => RPT.api.post(`${base}/open`, { path }),

    /* 当前已打开的数据库：[{ id, path, opened_at }] */
    list: () => RPT.api.get(`${base}/list`),

    /* 执行一条语句：{ columns, rows, rowcount, lastrowid } */
    execute: (id, sql, params) => RPT.api.post(`${base}/${encodeURIComponent(id)}/execute`, {
      sql,
      params: params === undefined ? null : params,
    }),

    /* 关闭会话 */
    close: (id) => RPT.api.del(`${base}/${encodeURIComponent(id)}`),
  }
})()

# DailyFit · 个人训练管理

DailyFit 是一个本地优先的个人训练管理工具。主页围绕月度训练日历组织训练记录和每日备注；单次训练包含动作、重量区块、训练组及独立训练备注。

## 使用

使用现代浏览器打开项目主页。由于背景、训练记录和每日备注使用 IndexedDB，建议通过本地静态服务器（例如 VS Code Live Server）访问。

主页从上到下包含品牌与工具栏、介绍和本地时钟、每日激励、月度训练日历、所选日期详情，以及训练统计。日期详情展示当天所有训练 session、添加训练入口和独立每日备注；可从训练条目按稳定 ID 重新打开并编辑。

训练统计只读取训练数据库中的 session：训练次数按 session 数量计数，训练天数按 localDate 去重。同一天多次训练分别计入次数；每日备注、旧版打卡和旧版休息日记录不会作为训练统计或日历训练标记。

## 数据存储与兼容

- 训练记录：IndexedDB `dailyfit.training.v1/sessions`。每次训练有独立稳定 ID，训练备注保存在对应 session。
- 每日备注：IndexedDB `dailyfit.notes.v1/dailyNotes`，按 localDate 唯一保存，与训练 session 分开。
- 背景图片：IndexedDB `dailyfit.visuals.v1/backgrounds`。
- 每日激励状态和收藏：DailyFit 专用 localStorage 键。
- 旧版打卡：localStorage `dailyfit.checkins.v1` 保留原数据，不在主页读取、写入、清理或转换为训练记录；它仍纳入备份、恢复和合并兼容。

主页不会清理任何存储。跨浏览器或来源的数据不会自动同步。

## 备份、恢复与合并

数据安全面板支持 V2 完整备份、完整恢复和合并恢复，并兼容 V1 旧备份。V1 文件不含训练 session 和每日备注，按旧版兼容规则处理时会保护当前这两个数据域。完整恢复和合并写入前会建立快照；冲突需按面板提示明确处理。备份 JSON 保留旧打卡原始 localStorage 字符串，以便兼容旧数据。

## 主要文件

- `index.html`：主页结构与备份/收藏对话框。
- `app.js`：训练日历、训练统计、日期详情和每日备注交互，不包含旧打卡主页业务。
- `training-calendar.js`：当天训练查询、摘要和按 session 的纯统计计算。
- `training-records.js`、`training-store.js`：训练模型与 IndexedDB 存储接口。
- `daily-notes-store.js`、`daily-note-panel.js`：每日备注存储与主页面板状态。
- `data-manager.js`：备份、恢复和合并；保留旧版打卡键的兼容处理。
- `checkin-records.js`：旧版记录辅助模块，保留供隔离测试和兼容代码使用；主页不加载该模块。

## 隔离回归测试

测试使用内存模拟 localStorage 和 IndexedDB，不访问浏览器用户数据。可用 Node.js 逐个运行 `tests/*.test.cjs` 中的测试文件。

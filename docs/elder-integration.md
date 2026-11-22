# 老人视角测试接入说明（elder-workbench）

> 2026-09-13 接入。乡筑顶栏新增「🧓 老人视角测试」按钮：把当前项目的照片原地交给
> 「老人视角智能体工作台」（http://yeye.chugao.art）的虚拟老人做体验评估，
**无需导出/搬运任何数据**。

## 使用

1. 打开任意项目（工作区页面），点顶栏「🧓 老人视角测试」
2. 勾选老人（8 位内置 + 照护者，可多选并行）
3. 选择项目照片（自动列出 world.photos；也可临时拖入别的截图）
4. 点「让他们体验」→ 约 20~100 秒出结果：每位老人七段结构化反馈
   （看到的/困难/为什么/会怎么做/建议检查/无法判断/严重程度），
   多角色时自动追加「综合老人视角」汇总（共性/特有/优先/需人工确认）

## 架构

```
乡筑前端(对话框) ──POST /api/v1/projects/:pid/elder-test──▶ 乡筑后端(:4100)
                                                              │ server/elder.ts
                                                              ├─ ensureToken() 自动登录
                                                              │   （xiangzhu_bot 账号，
                                                              │     token 缓存，401 自动重登）
                                                              └─HTTP──▶ http://yeye.chugao.art
                                                                          /api/evaluate/batch
                                                                          /api/compare
照片两种取法：material_id（后端直接读 work/materials 素材盘，原地取用）
            或 data_url（前端 canvas 压缩到 1280px 后上传）
```

## 新增/改动文件

| 文件 | 改动 |
|---|---|
| `server/elder.ts` | 新增：elder-workbench API 客户端（自动注册-or-登录、token 缓存、401 重登、batch+compare） |
| `server/app.ts` | 新增两条路由：`GET /:pid/elder-personas`、`POST /:pid/elder-test`（角色权限同素材上传） |
| `app/elder-test-dialog.tsx` | 新增：测试对话框组件（选老人/选照片/跑评估/渲染结果） |
| `app/workspace.tsx` | 顶栏 top-caption 加按钮 + 挂载对话框 |
| `app/globals.css` | `.top-elder-btn` 按钮样式 |
| `.env.local` | `ELDER_API` / `ELDER_USERNAME` / `ELDER_PASSWORD`（xiangzhu_bot 专用账号） |

## 运维要点

- **乡筑 API 重启后首次调用会自动登录**拿新 token（老人工作台 token 内存表重启即失效，本集成已自动处理，无需人工）
- 老人工作台账号：`xiangzhu_bot`（密码在 `.env.local`，与 elder-workbench 部署文档同一份）
- 评估走公网 HTTP，图片约 60~100 秒/角色（视觉模型），文字 20~40 秒；调用超时 320s
- 单角色失败自动隔离展示，不影响其他角色；汇总失败不阻塞单角色结果
- 审计：每次调用写入 audit（action=`elder.test`）

## 验证记录（2026-09-13）

- typecheck 零错误
- `GET elder-personas` → 8 位角色 ✓
- 假素材 ID → 404「素材不存在或已撤回」✓
- 缺照片 → 422 ✓
- 图片批量评估链路打通（乡村道路图 + 李爷爷/张奶奶）；测试时老人服务器 CLI
  出现过一次瞬时失败（并发视觉评估小内存抖动），重试即可；如频繁复现，
  可把 elder-workbench 的 `evaluateBatch` 并发降为 1

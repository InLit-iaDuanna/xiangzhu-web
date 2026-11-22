# 乡筑工作台 · 前端

乡村适老化建设辅助工作台 3.2.0 的前端仓库。包含建档、调试、方案工作台、协作区 UI、前端 API 代理和空间编辑器。

## 本地运行

```bash
npm install
cp .env.example .env.local
npm run dev
```

后端请使用配套的 [xiangzhu-server](https://github.com/InLit-iaDuanna/xiangzhu-server)；默认代理地址为 `http://127.0.0.1:4100`。

## 说明

- 服务端密钥只放在本机 `.env.local`，不提交。
- 项目运行数据、上传素材、依赖目录和构建缓存不在仓库中。
- UI 中的 3D/NPC 能力仍按项目路线图分阶段实现，mock 不代表真实仿真。

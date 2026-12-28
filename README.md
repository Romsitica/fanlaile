# 「饭来了」交付包

本文件夹是「饭来了」（融合人工智能的外卖订餐系统）相对于原项目「果子来了」的**全部新增内容**与**交接文档**，可整体拷贝/归档交接。

## 交付物清单

| 路径 | 说明 |
|---|---|
| `交接文档.md` | **主文档**：项目概述、四端子区地址、测试账号、架构、功能对照、四项 AI、目录结构、开发/部署/运维手册、配置安全、数据库概要、验收记录、已知限制、交接清单 |
| `接口清单.md` | 全部 API 列表（方法 / 路径 / 权限 / 说明） |
| `原项目改动说明.md` | 对原「果子来了」的唯一改动（nginx 两行 include）与回滚方法 |
| `源代码/fanlaile/` | 饭来了完整源码（Django 后端 + React 四端前端源码 + 已构建 `frontend/dist` + nginx/systemd 配置），已排除 `node_modules`、本地 `data/`、`media/`、`__pycache__` |
| `源代码/deploy/deploy_fanlaile.py` | 饭来了一键部署脚本（打包上传、迁移、发布四端页面、更新 nginx/systemd、自检） |

## 线上入口（四端子区）

| 端 | 地址 | 测试账号 | 密码 |
|---|---|---|---|
| 用户端 | https://guozilaile.cn/fanlaile-user/ | 13900000011 | fl123456 |
| 商户端 | https://guozilaile.cn/fanlaile-merchant/ | 13900000012 | fl123456 |
| 外卖员端 | https://guozilaile.cn/fanlaile-rider/ | 13900000013 | fl123456 |
| 管理员端 | https://guozilaile.cn/fanlaile-admin/ | 13800000001 | fladmin123 |

旧地址 `https://guozilaile.cn/fanlaile/` 已 301 重定向到用户端；四端共用接口 `https://guozilaile.cn/fanlaile/api/`。

## 快速部署（已有服务器环境）

```powershell
# 在「源代码」目录下（需本机安装 paramiko 并持有服务器 SSH 私钥）
python deploy\deploy_fanlaile.py --key <SSH 私钥路径>
python deploy\deploy_fanlaile.py --key <SSH 私钥路径> --check
```

部署目标：服务器 `/opt/fanlaile`（独立目录、独立 SQLite、独立 systemd 服务 `fanlaile`、独立 nginx 片段），不影响原项目 `/opt/fruits`。详细步骤、配置项与运维命令见 `交接文档.md`。

## 注意

- 本交付包**不包含**任何生产密钥、`config.env`、线上数据库或上传图片；服务器上首次部署会自动生成 `config.env` 并从原项目环境变量复制短信配置。
- 上线后建议修改管理员初始密码与测试账号密码；修改前端代码后需重新构建（`npm run build --prefix fanlaile\frontend`）再部署。

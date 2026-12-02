<img src="assets/icon-180.png" alt="Effort on Switch 图标" width="80" height="80">

# Effort on Switch

第一次切到一个 Magpie 模型，DeepSeek Harness 会选它支持的最高思考档。你随后手选的档位优先，下次切回来接着用。

假设你的启动模型用 **Medium**。切到另一个支持 **Max** 的模型，选择器会显示 **Max**。把它调成 **Low**，切回启动模型，你看到的是 **Medium**。再回来，就是刚才选的 **Low**。

## 安装

当前版本适配 **DSH 0.2.2-rc.5**。在 DSH 的插件市场打开「添加插件」，粘贴下面的安装包地址，启用后按宿主提示重新加载。

```text
https://github.com/ViCrack/dsh-effort-on-switch/releases/download/v0.1.0/dsh-effort-on-switch.tgz
```

如果用终端安装，请先完全退出桌面应用，运行下面的命令，再打开 DSH 并在插件管理页启用。

```sh
dsh plugin --profile desktop add https://github.com/ViCrack/dsh-effort-on-switch/releases/download/v0.1.0/dsh-effort-on-switch.tgz
```

[下载 v0.1.0](https://github.com/ViCrack/dsh-effort-on-switch/releases/tag/v0.1.0) · [查看版本记录](https://github.com/ViCrack/dsh-effort-on-switch/releases)

## 切换时会发生什么

| 你做的事 | 选择器的结果 |
| --- | --- |
| 首次切到有 `Low / Medium / High` 三档的模型 | **High** |
| 首次切到最高为 `XHigh` 或 `Max` 的模型 | 分别选 **XHigh** 或 **Max** |
| 把当前模型手动调成 `Low` 或 `Off` | 切走再回来仍用手选档，只要模型还支持它 |
| 手动选了 `Default`，或切回原本配置为 `Default` 的启动模型 | 继续交给提供方决定 |
| 切到只提供 `Off` 或没有思考档的模型 | 沿用 DSH 的原生选择 |

鼠标、键盘和网页端的 `/model` 共用这条策略。插件按 DSH 目录给出的档位顺序选择，Magpie 下次同步新增模型或档位后，下一次切换就能读到。你手选的档位如果被提供方撤掉，插件会在剩余档位里选最高。

## 启动模型和已有配置

新建会话继续使用你保存的启动模型和档位，恢复会话时也沿用 DSH 已保存的选择。切换到临时使用的 Magpie 模型时，DSH 把选择记在当前会话里。要调整启动模型的档位，可以切回它，再从思考档菜单里选择。

插件识别 provider ID `magpie` 和 `magpie-` 前缀，包括 `magpie-responses` 和 `magpie-anthropic`。插件按 provider 和模型 ID 在当前 DSH profile 中保存手选偏好。它直接读取模型目录，你可以删掉专门为切换维护的逐模型清单。如果 `effort-default-fallback` 还管着其他默认值，可以继续保留它。

## 验证与兼容性

克隆仓库后可运行以下命令。测试覆盖模型菜单、`/model`、启动档位、手选记忆和没有思考档的模型。宿主内部的会话选择接口随预发布版本变动，因此安装包声明了已适配的具体 DSH 版本。

```sh
npm ci
npm run check
npm test
```

Magpie 关于启动默认和切换默认的讨论见 [magpie#2603](https://github.com/yetone/magpie/issues/2603)。

[MIT License](LICENSE)

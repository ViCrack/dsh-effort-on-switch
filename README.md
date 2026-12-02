<img src="assets/icon-180.png" alt="Effort on Switch 图标" width="80" height="80">

# Effort on Switch

在 DeepSeek Harness 里，思考档菜单只显示模型支持的具体档位，不再额外出现 `Default`。首次切到一个模型时选最高档；你手动换了档，下次切回来就用你选的。内置提供方、自定义端点和 Magpie 都适用。

假设你的启动模型用 **Medium**。切到另一个支持 **Max** 的模型，选择器会显示 **Max**。把它调成 **Low**，切回启动模型，你看到的是 **Medium**。再回来，就是刚才选的 **Low**。

## 安装

当前版本适配 **DSH 0.2.2-rc.5**。在 DSH 插件市场打开「添加插件」，输入下面的 npm 包名。安装后启用插件，并按提示重新加载。旧版用户请升级到 **0.3.1**；0.3.1 修复了模型菜单刷新目录时报 `agentDefaultModel` 注入错误的问题。0.2.0 只改变切换时的选择，菜单仍保留 `Default`。

```text
dsh-effort-on-switch
```

如果用终端安装，请先完全退出桌面应用，运行下面的命令，再打开 DSH 并在插件管理页启用。

```sh
dsh plugin --profile desktop add dsh-effort-on-switch
```

[查看 npm 包](https://www.npmjs.com/package/dsh-effort-on-switch) · [下载最新安装包](https://github.com/ViCrack/dsh-effort-on-switch/releases/latest) · [查看版本记录](https://github.com/ViCrack/dsh-effort-on-switch/releases)

## 切换时会发生什么

| 你做的事 | 选择器的结果 |
| --- | --- |
| 首次切到有 `Low / Medium / High` 三档的模型 | **High** |
| 首次切到最高为 `XHigh` 或 `Max` 的模型 | 分别选 **XHigh** 或 **Max** |
| 把当前模型手动调成 `Low` 或 `Off` | 切走再回来仍用手选档，只要模型还支持它 |
| 之前使用 `Default`，或启动模型没指定档位 | 有手选记录时恢复该档，否则使用模型支持的最高档；下拉不再额外显示 `Default` |
| 模型只提供 `Off`，或没有思考档 | 只提供 `Off` 就用 `Off`；没有档位就不显示思考档菜单 |

鼠标、键盘和网页端的 `/model` 共用这条策略。模型目录更新后，插件会在下次切换时读取新的档位。你手选的档位如果被提供方撤掉，插件会在剩余档位里选最高。

## 启动模型和已有配置

新建和恢复会话都保留已指定的具体档位。未指定档位的前台会话按模型选档，不会把自动选择写回启动设置。自动审查和压缩摘要不受影响。切到其他模型时，DSH 把选择记在当前会话里。要调整启动模型的档位，可以切回它，再从思考档菜单里选择。

偏好按提供方和模型 ID 分开保存。同名模型接在两个端点上，可以各用各的档位。从 v0.1.0 升级后，之前为 Magpie 模型选过的档位会继续生效。新提供方和新模型直接读取 DSH 的模型目录，无需另配清单。

## 验证与兼容性

克隆仓库后可运行以下命令。测试覆盖模型菜单、`/model`、启动档位、手选记忆和没有思考档的模型。宿主内部的会话选择接口随预发布版本变动，因此安装包声明了已适配的具体 DSH 版本。

```sh
npm ci
npm run check
npm test
```

Magpie 关于启动默认和切换默认的讨论见 [magpie#2603](https://github.com/yetone/magpie/issues/2603)。

[MIT License](LICENSE)

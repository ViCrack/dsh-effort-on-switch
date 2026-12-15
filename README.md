<img src="assets/icon-180.png" alt="Effort on Switch 图标" width="80" height="80">

# Effort on Switch

在 DeepSeek Harness 里，思考档菜单只显示模型支持的具体档位，不再额外出现 `Default`。首次切到一个模型时选最高档；你手动换了档，下次切回来就用你选的。内置提供方、自定义端点和 Magpie 都适用。

假设你的启动模型用 **Medium**。切到另一个支持 **Max** 的模型，选择器会显示 **Max**。把它调成 **Low**，切回启动模型，你看到的是 **Medium**。再回来，就是刚才选的 **Low**。

## 安装

当前版本 **0.3.8** 适配 DSH **`>=0.3.0-rc.1 <0.4.0-0`**，包含已安装的 **0.3.0-rc.2**。在 DSH 插件市场打开“添加插件”，输入下面的 npm 包名。安装后启用插件，并按提示重新加载。0.3.8 放宽宿主版本声明，兼容 0.3.x；插件使用的模型目录服务和 `modelController.catalog` 接口在 0.3.0-rc.1 起提供。仍在使用 0.2.2-rc.5 的用户请留在 **0.3.6**。0.3.6 新增 `protectDefault` 配置（执行 `magpie dsh model default` 后可设为 `false`，让 DSH 保存默认模型）。0.3.5 把上次用过的模型记在 cookie 里（桌面端每次启动的 GUI 端口都会变，localStorage 会随之丢失），避开 DSH 在应用运行期只取一次目录导致的陈旧默认（0.3.3 的“主机目录投影”会把自己钉在第一个记下的模型上），0.3.2 那种“同提供方第一个模型”的猜测已撤回；0.3.1 修复了模型菜单刷新目录时报 `agentDefaultModel` 注入错误的问题。0.2.0 只改变切换时的选择，菜单仍保留 `Default`。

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
| 切到另一个模型，然后开新会话 | 新会话打开你上次切到的模型；`protectDefault: false` 时同时写回 DSH 默认，默认时只记在页面 cookie，不改启动配置 |
| 启动或上次用的模型已被提供方移除 | 新会话打开你更早用过、且仍在目录里的模型；一个都不在就沿用配置里的默认模型，插件不猜 |
| 模型只提供 `Off`，或没有思考档 | 只提供 `Off` 就用 `Off`；没有档位就不显示思考档菜单 |

鼠标、键盘和网页端的 `/model` 共用这条策略。模型目录更新后，插件会在下次切换时读取新的档位。你手选的档位如果被提供方撤掉，插件会在剩余档位里选最高。

## 默认模型归属

`protectDefault` 决定切换模型时要不要让 DSH 自己保存默认值：

| 值 | 行为 | 适用场景 |
| --- | --- | --- |
| `true`（默认） | 切换只改当前会话，启动配置保持不动；上次使用的模型记在页面 cookie，新会话从 cookie 里恢复 | Magpie 还在管理 `agent-default-model` 的 `model` 字段 |
| `false` | 切换时调用 DSH 的 `agentDefaultModel.saveSelection()`，直接把新模型写回 profile 配置 | 已执行 `magpie dsh model default`，由 DSH 管理默认模型 |

在 profile 的 `cordis.patch.yml` 里覆盖插件配置：

```yaml
- id: dsh-effort-on-switch
  config:
    protectDefault: false
```

`false` 模式下，页面 cookie 里的最近模型仍会用于空白会话；DSH 同时把这次选择写回 profile 配置，之后由 DSH 的默认模型接管。

## 启动模型和已有配置

新建和恢复会话都保留已指定的具体档位。未指定档位的前台会话按模型选档，不会把自动选择写回启动设置。自动审查和压缩摘要不受影响。你切过的模型（最近 8 个）记在页面 cookie 里，重启 DSH 后仍在；新会话打开最近用过、且仍在目录里的模型，座位上的模型名和实际请求走的模型一致。要调整启动模型的档位，可以切回它，再从思考档菜单里选择。

偏好按提供方和模型 ID 分开保存。同名模型接在两个端点上，可以各用各的档位。从 v0.1.0 升级后，之前为 Magpie 模型选过的档位会继续生效。新提供方和新模型直接读取 DSH 的模型目录，无需另配清单。

如果你上次用的模型已经从目录里消失（例如在 Magpie 里取消选中，或提供方下线了它），新会话会退到你更早用过、仍然可用的模型；一个都没有就沿用配置里的默认模型。原来的档位记录留着不动，模型回来后再切回它，旧档位照样生效。目录本身读不出来时，插件退回 DSH 原生目录，不会让模型列表变空。

## 验证与兼容性

克隆仓库后可运行以下命令。测试覆盖模型菜单、`/model`、启动档位、手选记忆和没有思考档的模型。宿主内部的会话选择接口随预发布版本变动，因此安装包声明了已适配的具体 DSH 版本。

```sh
npm ci
npm run check
npm test
```

Magpie 关于启动默认和切换默认的讨论见 [magpie#2603](https://github.com/yetone/magpie/issues/2603)。

[MIT License](LICENSE)

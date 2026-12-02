# Agent Notify for VS Code

[English](README.md) | 简体中文

在 Claude Code 完成任务、请求授权或向你提问时，弹一个 Windows 系统通知。本地 VS Code 和 Remote-SSH 都可以使用。

很多人说，把任务交给 agent 之后就可以去泡杯茶、刷会儿手机。但现实往往是：切出 VS Code 看文献、刷网页，回来才发现 agent 一直在等你授权，或者卡在几个拿不准的问题上——这段时间其实白等了。Agent Notify 就是为了解决这个问题：当 agent 需要你时，Windows 会弹出系统级通知，让你第一时间知道。

> Agent Notify 与 Anthropic 无关。“Claude”和“Claude Code”是 Anthropic 的商标。

## 它做了什么

Agent Notify 把 Claude Code 的 hooks 接到 Windows 通知上。执行 **Agent Notify: 安装 / 更新 Claude Hooks** 后，扩展会向**当前项目**的 Claude 配置文件合并 **4 个 hooks**：

```text
<workspace>/.claude/settings.local.json
```

| Hook | 触发时机 | 通知 |
|---|---|---|
| `Stop` | Claude 完成一轮任务 | Claude 完成任务 |
| `PermissionRequest` | Claude 请求工具授权 | Claude 需要授权 |
| `Elicitation` | Claude 通过 AskUserQuestion 提问 | Claude 需要你的回答 |
| `Notification` | Claude Code 发送其他通知（如等待输入） | Claude 通知 |

安装后的条目大致如下（简化版；真实命令还包含随机 nonce，并把事件追加到事件文件）：

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": "...", "async": true, "shell": "bash" }
        ]
      }
    ],
    "PermissionRequest": [ ... ],
    "Elicitation": [ ... ],
    "Notification": [ ... ]
  }
}
```

每个 hook 会把事件 JSON 追加到：

```text
<workspace>/.claude/notify/events.jsonl
```

扩展轮询这个文件，并弹出 Windows Toast。

**它不会做的事**

- **不会修改全局 `~/.claude/settings.json`。**
- 只增删自己带 `AGENT_NOTIFY_HOOK_V1` 标记的条目，其他 hooks 和设置保持不变。
- 只有你显式运行安装命令并确认预览后才会写入；不会静默修改配置。
- 不读取 Claude 的对话记录，也不访问网络。

随时可以用 **Agent Notify: 移除 Claude Hooks** 撤销。

## 功能

- 覆盖 Claude Code 的四类事件：任务完成、授权请求、提问、通用通知。
- 本地和 Remote-SSH 都可用。扩展运行在 Windows 侧（`extensionKind: ["ui"]`），通过 `workspace.fs` 读取工作区文件。
- 默认只在 VS Code 窗口失焦时弹系统通知。
- 授权请求和紧随其后的通知/完成会去重，避免一次授权弹两条。
- 事件日志静默维护：最多 300 条、7 天未写入、或超过 2 MB；也可以手动清空。
- 无网络请求、无遥测、零运行时依赖。
- 可配置冷却时间、声音、轮询间隔和 Windows AppUserModelID。

## 安装

### 从商店安装

在扩展视图搜索 **Agent Notify**，或打开：

```text
https://marketplace.visualstudio.com/items?itemName=yuankuanzhang.agent-notify-for-vscode
```

### 从 VSIX 安装

1. 打开扩展视图（`Ctrl+Shift+X`）；
2. 点击 `...` → **Install from VSIX...**（也可以把 `.vsix` 拖进扩展视图）；
3. 选择文件，按提示重载窗口。

Remote-SSH 场景请安装到**本地**窗口。扩展运行在 Windows 侧，远端不需要安装。

## 首次使用

1. 打开一个工作区（本地或 Remote-SSH）；
2. 运行 **Agent Notify: 安装 / 更新 Claude Hooks**（首次激活时也会提示）；
3. 确认预览；正在运行的 Claude Code 会话需要重新打开才能加载新 hooks；
4. 运行 **Agent Notify: 发送测试通知** 验证通知通道。

## 环境要求

- VS Code 1.94 或更高；
- Windows 10/11（其他平台回退为 VS Code 通知）；
- Claude Code（CLI 或 VS Code 扩展）；
- 生成 hook 命令需要 `bash`（Windows 上为 Git Bash）或 PowerShell；
- Remote-SSH：远端 Linux 需要 `bash`，扩展本身仍然装在本地。

## 命令

| 命令 | 说明 |
|---|---|
| Agent Notify: 安装 / 更新 Claude Hooks | 向 `.claude/settings.local.json` 合并四个 hooks |
| Agent Notify: 移除 Claude Hooks | 只删除 Agent Notify 自己的 hook 条目 |
| Agent Notify: 发送测试通知 | 弹一条测试通知 |
| Agent Notify: 开启 / 关闭通知 | 切换通知开关 |
| Agent Notify: 查看事件日志 | 打开 `.claude/notify/events.jsonl` |
| Agent Notify: 清空事件日志 | 清空一个或全部工作区的事件日志 |
| Agent Notify: 切换语言 (English / 中文) | 在英文和简体中文之间切换扩展提示 |

## 设置

| 设置 | 默认值 | 说明 |
|---|---|---|
| `agentNotify.language` | `en` | 通知和扩展提示的语言（`en` 或 `zh-cn`） |
| `agentNotify.enabled` | `true` | 总开关 |
| `agentNotify.onlyWhenUnfocused` | `true` | 仅窗口失焦时弹系统通知 |
| `agentNotify.notifyOnStop` | `true` | 任务完成通知 |
| `agentNotify.notifyOnPermission` | `true` | 授权请求通知 |
| `agentNotify.notifyOnNotification` | `true` | 通用通知 |
| `agentNotify.notifyOnElicitation` | `true` | 提问通知 |
| `agentNotify.cooldownMs` | `3000` | 通知冷却（毫秒） |
| `agentNotify.pollIntervalMs` | `1000` | 事件文件轮询间隔（毫秒） |
| `agentNotify.eventFile` | `.claude/notify/events.jsonl` | 相对工作区根目录的事件文件 |
| `agentNotify.hookShell` | `auto` | `auto` / `bash` / `powershell` |
| `agentNotify.autoPromptInstall` | `true` | 工作区未安装 hooks 时提示 |
| `agentNotify.sound` | `false` | 通知声音 |
| `agentNotify.toastAppId` | `Microsoft.VisualStudioCode` | Windows AppUserModelID |
| `agentNotify.eventLogMaxEvents` | `300` | 只保留最近 N 条；0 关闭 |
| `agentNotify.eventLogMaxAgeDays` | `7` | N 天未写入则清空；0 关闭 |
| `agentNotify.eventLogMaxBytes` | `2097152` | 超过该字节数则清空；0 关闭 |

设置前缀已改为 `agentNotify.`。旧 `claudeAlert.` 前缀下的配置仍然会被读取，旧命令 ID 也保留为隐藏别名。从 1.0.x 升级后，请重新执行一次 **安装 / 更新 Claude Hooks**，让 hooks 写入新的 `.claude/notify/events.jsonl` 路径。

`agentNotify.language` 只影响运行时文案（通知、弹窗、输出通道）；命令标题和设置描述仍跟随 VS Code 的显示语言。

## 工作原理

```text
Claude Code hooks（Stop / PermissionRequest / Elicitation / Notification）
        │  stdin JSON
        ▼
<workspace>/.claude/notify/events.jsonl
        │  workspace.fs 轮询（本地或 vscode-remote）
        ▼
Windows 侧扩展 → 去重 / 冷却 → Windows Toast
```

## 事件日志

- 路径：`<workspace>/.claude/notify/events.jsonl`；
- 只存在于工作区本地，并加入 `.git/info/exclude`；
- 每条事件带安装时生成的随机 nonce，伪造事件会被忽略；
- 自动维护是静默的，只在 **Agent Notify** 输出面板留一行记录。

## 隐私与安全

- **无网络请求、无遥测。**
- hooks 是本地 shell 命令，只把事件 JSON 追加到工作区文件。
- 扩展只读写工作区内的文件（以及扩展目录里的 Toast 脚本）。
- Windows Toast 由随扩展打包的 `resources/toast.ps1` 渲染，参数通过 argv 传递，不拼接 shell 字符串。
- 扩展是开源的。安装 hooks 前建议阅读 `src/install/hookInstaller.ts` 和 `src/install/hookCommand.ts`。

## 已知限制

- 系统 Toast 仅限 Windows；其他平台回退为 VS Code 通知。
- 窗口在前台时默认不弹系统通知，除非关闭 `onlyWhenUnfocused`。
- 多个 VS Code 窗口打开同一工作区时，可能重复弹通知。
- Claude Code 需要重新加载配置；正在运行的会话要重开。
- 扩展不读取对话记录。

## 故障排查

- **没有弹窗**：打开 **Agent Notify** 输出面板，运行“发送测试通知”，检查 Windows 通知设置和专注助手。
- **hooks 未生效**：重新打开 Claude Code 会话，确认 `.claude/settings.local.json` 中有四个条目。
- **Remote-SSH**：扩展装在本地；hooks 通过 `workspace.fs` 写到远端工作区。
- **通知太多**：增大 `cooldownMs` 或关闭部分事件类型。

## 开发

```bash
npm ci
npm run typecheck
npm test
npm run build
```

## 声明

- 代码由 **Claude Code**（Anthropic 的 AI 编程工具）生成。
- 作者具有 Python 编程经验，但不具备审核 TypeScript、VS Code 扩展和 Windows Toast 相关代码的能力。
- 本项目按 MIT 协议“按原样”提供，不附带任何担保。
- Agent Notify 与 Anthropic 无关。

## License

MIT

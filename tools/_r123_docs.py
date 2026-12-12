import io

# ---- 跨项目手册 §8.102 + 头部 ----
p = 'docs/Playwright测试矩阵与执行手册.md'
s = io.open(p, encoding='utf-8').read()
s = s.replace('> 最后更新：2026-12-12（§8.101 后台 B/C 闭环：反馈 initData + 工单 + 客服回复）',
              '> 最后更新：2026-12-12（§8.102 删除墓碑 / 目标时长语义 / 自动退款四道护栏）', 1)
assert '### 8.102' not in s
section = """

### 8.102 第一百二十三轮：讲稿复活、目标时长语义漂移、退款自动化的跨项目判据

**问题 1：免费期删除的云稿，重新付费后复活。** 根因是「删除动作」跨权益态丢失：免费用户点删除时本地删掉了，DELETE /scripts 却被服务端 `pro_required` 拒绝，前端 `catch(e){}` 静默吞掉；重购 Pro 后 `cloudList()` 返回旧稿，`reconcileScripts()` 按「仅云端存在」把它们全部回写本地。**通用修法：删除墓碑必须持久化且与内存态解耦。** 本项目做法：`state.cloudDeletedIds`（localStorage，上限 500）在 `deleteScript()` 触发删除时立即写入；`syncScripts()` 先 `retryCloudTombstones()` 补删，再用墓碑集合过滤 `cloudList()` 结果，只有服务端 200/404 才 `clearCloudTombstone()`；内存 `pendingCloudDeletes` 只挡在途竞态，不承担跨刷新记忆。**跨项目规则：任何「有权限门槛的删除」都要把失败状态落盘成墓碑，否则权限恢复时数据必然复活。**

**问题 2：目标时长秒数自己变化。** 根因是 UI 把两个不同语义混进同一个槽位：Pro 未显式设定目标时，`renderTimedUI()` 把 `readDurationMinutes(content)`（字数估算，中韩 250 字/分 + 拉丁 600 字符/分）当成「目标时长」展示。用户「保存为新讲稿」后正文变了，估算值随之变化，看起来像设定被篡改。**通用修法：展示位与语义一一对应。** 目标槽位只在 `enabled===true` 时显示用户显式设定值，其余恒 0；字数估算保留在独立的「当前讲稿估算」区域，并用 hint 说明计算口径。全语言同步，iOS 源码守卫断言三处槽位（summary / mainBtn.title / homeDur）同源。**跨项目规则：估算值、默认值、用户设定值绝不能共用同一展示位；否则用户必然认为自己的设定被改。**

**问题 3：退款从「人工审核」改为「自动审核即时退款」。** 用户明确要求「有申请就批准、立刻退 Stars、立刻关 Pro、面板显示未解锁并删除有效期」。**自动化不等于去掉护栏**：保留 ① 归属校验（深链短 token 按 user_id 反查 charge_id，跨账号订单拒绝）；② 14 天窗口 + 未退款；③ D1 原子占位 `claimRefund`（`UPDATE payments_stars SET status='refunding' WHERE ... AND status='completed'`，changes>0 才抢到），杜绝 webhook 重投/连点重复退款；④ 只有 `refundStarPayment` 返回 ok:true 才 `recordRefundTxn` 撤 Pro 写审计。Bot API 失败/拒绝一律 `releaseRefundClaim()` 归还占位、保留 Pro、明确告知未退款；成功后 `pro-status` 立即返回 false，前端 `applyProDowngrade()` 清 `proExpiresAt`，`renderProState()` 隐藏有效期并显示七语「未解锁 Pro 会员」。申请单仍落库（source=bot_auto）并由退款事务结案，保留审计链。**跨项目规则：资金自动化必须有原子占位 + 平台回执才撤权双重护栏；「自动审核」只是省掉人工点击，不是省掉校验。**

**Playwright / 源码守卫复用点**：A106 用 mock fetch 模拟「免费态 DELETE 403 → 重购 Pro 后云端仍返回旧稿」，断言墓碑持久化、补删、不过滤回活；A107 断言未设定目标恒 0、显式设定后改正文目标不变、估算仍在独立区。iOS 守卫新增三处目标槽位同源断言 + 七语「自动审核/立即退款」+ 七语「未解锁 Pro 会员」。单测 c2/c3 改为「无订单不退款 / 有订单即时退款并撤 Pro」，mock D1 支持 refunding 占位与归还。
"""
s = s.rstrip() + '\n' + section
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('doc updated')

# ---- CHANGELOG ----
p = 'CHANGELOG.md'
s = io.open(p, encoding='utf-8').read()
marker = '\n## 2026-12-12（第一百二十二轮）feat — 后台反馈工单与客服回复闭环'
assert marker in s
entry = """
## 2026-12-12（第一百二十三轮）fix/feat — 讲稿复活、目标时长语义、退款自动化

- **修缺陷**：免费期删除的云讲稿在重新购买 Pro 后复活。根因是删除请求被服务端 `pro_required` 拒绝且被静默吞掉，重购后云端旧稿以「仅云端存在」身份全部回写。改为持久化删除墓碑 `cloudDeletedIds`：删除即落盘、同步先补删再按墓碑过滤云端列表，服务端确认后才清除。
- **修缺陷**：Pro 未设定目标时长时，主页显示的是「当前讲稿字数估算」，改正文/保存为新稿后秒数自己变，用户误以为设定被改。改为目标槽位只显示显式设定值，未设定恒 0；字数估算保留在独立区域并说明口径。七语文案同步。
- **新功能**：退款从「人工审核」改为自动审核即时退款。`/paysupport_<token>` 命中本人未退订单后自动审核 → D1 原子占位 → Bot API 真实退 Stars → 成功后即时撤 Pro、写审计、回执说明已到账；失败归还占位、保留 Pro、明确未退款。保留归属校验、14 天窗口、幂等占位、平台回执四道护栏。Pro 面板七语改为「未解锁 Pro 会员」，有效期随降级隐藏。
- **为什么**：用户真机反馈三次——删稿复活、秒数漂移、退款要审核，均为语义/状态跨权益态丢失，不是偶发 BUG。
- **怎么验证**：单测 200/200（c2 无订单不退款、c3 即时退款撤 Pro、refunding 占位/归还 mock）；iOS 守卫 436/436、i18n 全过；E2E A106 墓碑不过滤复活、A107 目标语义稳定。
- **涉及文件**：`index.html`、`p3-payments/payments-worker.js`、`p3-payments/test-payments.mjs`、`p3-payments/test-refund.mjs`、`verify-ios-editor.mjs`、`e2e/a-layer.spec.mjs`、`docs/Playwright测试矩阵与执行手册.md`。
"""
s = s.replace(marker, '\n' + entry + marker, 1)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('changelog updated')

# ---- memory ----
p = '.workbuddy/memory/2026-12-12.md'
s = io.open(p, encoding='utf-8').read()
s = s.rstrip() + """

## r123（20:16 真机三反馈）
- **讲稿复活根因**：免费期 `deleteScript` 的 DELETE 被服务端 pro_required 拒，静默吞；重购 Pro 后 cloudList 把旧稿当 cloudOnly 全拉回。修：持久化墓碑 `state.cloudDeletedIds`（≤500）+ sync 前补删 + cloud 列表按墓碑过滤，200/404 才清墓碑。A106 覆盖。
- **秒数自变根因**：Pro 未显式设目标时主页把 `readDurationMinutes(content)` 估算值显示在「目标时长」槽位；正文变 → 秒数变。修：目标槽位三处（summary/mainBtn.title/homeDur）统一 `targetOn ? targetText : zero`，估算留在 `timedStats`。A107 + iOS 守卫覆盖。
- **退款自动化**：`/paysupport_<token>` 从只写申请单改为自动审核即时退。四护栏：归属（token 按 user_id 反查）、14 天窗口、D1 `claimRefund` 原子占位（completed→refunding）、Bot API ok:true 才 `recordRefundTxn` 撤权；失败 `releaseRefundClaim`。回执「退款已自动审核通过并立即执行」；pro-status 即时 false，前端面板七语「未解锁 Pro 会员」+ 隐藏有效期。
- **价格纪律**：月付仍临时 1⭐，年付 4000⭐，未动。
"""
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('memory updated')

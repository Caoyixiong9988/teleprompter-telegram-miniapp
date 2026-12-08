import io

p = '.workbuddy/memory/2026-12-08.md'
s = io.open(p, encoding='utf-8').read()

log = r'''

## 第九十三轮：播放双滚动条 / 暂停黄块错位 / 点击复位开头（2026-12-08）

三张真机截图（iPhone 遥控播放，151 字稿）三 bug，全部取证→修复→回归。

**取证脚本**：`tools/diag-r93.mjs`（播放/暂停黄块几何 + 原生滚动条）、`diag-r93b.mjs`（chromium+webkit 真实点击）、`diag-r93c.mjs`（短稿 151 字）、`diag-r93d.mjs`（selectionchange 抢写 caret 时序）。

**根因**：
1. 双滚动条 = iOS WKWebView 的 `-webkit-overflow-scrolling:touch` 单独生成触控滚动层，`overflow:hidden` 关不掉原生 indicator，与蓝色 `#playProgress` 并存。Chromium 实测 playing 时 scrollbar 宽 0 → 假阴性。
2. 暂停黄块飞屏 = `#readMark` 是 `#viewport`(可滚) 内绝对定位元素，`setPlaying(false)` 把位移从 `transform:-offset` 换成 `scrollTop=offset` 后黄块随内容滚走；实测距阅读线从 -44px 变 **-21564px**（差一个 offset）。旧代码"视觉位置不变无需重画"假设错误。
3. 点击复位开头 = 真机时序 `selectionchange`（WKWebView 光标塌缩开头，写 caret≈0）→ `seekAtClientY` 显式定位（head=34707）→ 点 ▶ 的 `hadCaret` 分支用旧 caret=0 覆盖显式起点。两套起点意图未互斥。

**修法**：① 播放态 `-webkit-overflow-scrolling:auto` + `::-webkit-scrollbar` 系列 display:none；② `updateReadMark` 拆 `screenTop`（判定）与 `style.top=screenTop+scrollTop`（赋值），`setPlaying(false,keepMark)` 新增 `updateReadMark(true,true)` 重画；③ `seekAtClientY` 清 caret + `caretSeekIgnoreUntil=+600ms`。

**门禁**：单测 180、i18n 65、iOS 393（新增 scrollTop 补偿断言；3 个旧断言更新为新语义）、E2E chromium/webkit 各 106（A35/A36/A37 新增；A22 旧"坐标不得跳变"断言改验证黄块重画后落视口内）。
**坑**：iOS 门禁 3 项失败全是旧断言锁旧行为——①"else if !keepMark hideReadMark"源码正则；② hide spy 计数（jsdom mock 下重画判定滚出视口调 hide，是桩副作用）；③ 暂停态 top 断言受 jsdom 残留 scrollTop=162.75 影响（显式归零后 68，再设 120 验补偿得 188）。

**文档**：手册 §8.69、CHANGELOG 第九十三轮。本轮纯前端无 i18n 新增（键数仍 297）。
'''

if '## 第九十三轮' not in s:
    io.open(p, 'w', encoding='utf-8').write(s + log)
    print('log appended')
else:
    print('already present')

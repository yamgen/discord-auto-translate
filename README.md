# Discord Auto Translate (Chrome Extension)

ブラウザ版 Discord（`discord.com` / `ptb.discord.com` / `canary.discord.com`）のメッセージを、**React のクラッシュ（エラー画面・リロード強制）を起こさずに自動翻訳**して原文の下に並記表示する Manifest V3 Chrome 拡張機能です。

## なぜブラウザ標準翻訳だと Discord が落ちるのか・どう回避しているか

Chrome 標準のページ翻訳は、ページ内の既存テキストノードを `<font>` 要素でラップしたり置き換えたりします。Discord の Web UI は React で構築されているため、React が管理する DOM ツリーと実際の DOM が不整合になり、`removeChild` / `insertBefore` で `NotFoundError` が発生してクラッシュ画面（「おっと！何かがおかしいようです」→ リロード）に遷移します。

本拡張では以下によりクラッシュを根本から回避しています：

1. **既存 DOM の完全非破壊（読み取り専用）**: Discord のメッセージ要素（`[id^="message-content-"]`）内のテキストノードや属性を一切変更・ラップしません（状態管理も `WeakMap` で DOM 外に保持）。
2. **独立した兄弟要素として並記表示**: メッセージコンテナ末尾に拡張独自の `<div class="dat-translation notranslate" translate="no">` を追加し、原文の下に翻訳結果を表示します。React の `removeChild` / `insertBefore` や編集モード切替、仮想スクロールによる DOM 再生成と干渉しません。
3. **ブラウザ標準翻訳の誤作動防止（デフォルト ON）**: `<html translate="no">` と `<meta name="google" content="notranslate">` を注入し、Chrome 標準翻訳がうっかり起動して Discord を落とす事故も防ぎます。

## 主な機能

- **APIキー不要の翻訳**:
  - **自動モード（デフォルト）**: Chrome 内蔵のオンデバイス翻訳 API（`Translator` / `LanguageDetector`）が即利用可能ならローカル翻訳し、未対応環境・未対応言語では自動的に Google 翻訳の無料エンドポイント（Background Service Worker 経由）へフォールバックします。
  - 設定で「Google翻訳のみ」「Chrome内蔵翻訳のみ」にも切り替え可能です。
- **日本語メッセージの自動スキップ**: ターゲット言語が日本語の場合、日本語メッセージや URL・記号・絵文字のみの投稿は自動でスキップします（中国語の漢字のみの文は正しく翻訳対象になります）。
- **Discord 向けテキスト保護**: コードブロック（```` ``` ````）の除外、インラインコード・メンション・URL の保護、`(編集済み)` ラベルの除外に対応しています。
- **チャンネル別・サーバー別の ON/OFF 切替**: ポップアップから現在開いているチャンネルやサーバー単位で翻訳を切り替えられ、「全チャンネル有効（個別除外）」と「許可チャンネルのみ有効」の 2 モードを選べます。
- **軽量動作**: `IntersectionObserver` による画面内優先翻訳、LRU キャッシュ（仮想スクロール時の再翻訳防止）、同時リクエスト数制御と自動リトライを搭載しています。

## インストール方法（ビルド不要）

1. Chrome で `chrome://extensions/` を開きます。
2. 右上の **「デベロッパー モード」** を ON にします。
3. **「パッケージ化されていない拡張機能を読み込む」** をクリックし、このリポジトリのルートフォルダ（`manifest.json` があるフォルダ）を選択します。
4. ブラウザで Discord を開くと自動翻訳が開始されます（すでに開いていた場合は一度タブを再読み込みしてください）。

## テストの実行

Node.js v22 以降の組み込みテストランナーで実行できます（外部パッケージのインストール不要）：

```bash
npm test
```

## ディレクトリ構成

```text
├── manifest.json                   # Chrome Extension Manifest V3 設定
├── icons/                          # 拡張機能アイコン (16 / 48 / 128px)
├── src/
│   ├── shared/
│   │   ├── constants.js            # 定数・対応言語・デフォルト設定
│   │   ├── settings.js             # 設定管理・URLパース・チャンネル有効判定
│   │   ├── text-utils.js           # テキスト抽出・プレースホルダ保護・言語判定
│   │   └── cache.js                # LRU 翻訳キャッシュ
│   ├── background/
│   │   ├── google-translate.js     # Google翻訳クライアント（チャンク分割・リトライ）
│   │   ├── rate-limiter.js         # 並列数制限・重複排除キュー
│   │   └── service-worker.js       # Background Service Worker
│   ├── content/
│   │   ├── loader.js               # Content Script ES Module ローダー
│   │   ├── chrome-translator.js    # Chrome内蔵 Translator API ラッパー
│   │   ├── discord-dom.js          # React非破壊DOM操作・翻訳描画・notranslate保護
│   │   ├── content.js              # メイン監視コントローラ (Mutation/Intersection/SPA)
│   │   └── content.css             # Discord テーマ対応スタイル
│   └── popup/
│       ├── popup.html              # ポップアップ UI
│       ├── popup.css               # スタイル
│       └── popup.js                # ポップアップ制御
└── tests/                          # 自動テスト群
```

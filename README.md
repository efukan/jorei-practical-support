# 条例Webアーカイブひもとき (Ordinance Web Archive Himotoki)

> **括弧を薄く、定義語を引き**  
> **参照・引用条文を、その場に。**

条例Webアーカイブデータベース（jorei.slis.doshisha.ac.jp）の条文を読みやすく整えるGoogle Chrome拡張機能です。「法令ひもとき」「e-Gov法令ひもとき」に続く**ひもときシリーズ**の姉妹作として、自治体条例の調査・読解・法制執務実務を強力にサポートします。

> **本拡張機能は個人が開発した非公式ツールです。** 条例Webアーカイブデータベースの運営者、およびe-Gov法令APIを提供するデジタル庁とは関係ありません。

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-条例Webアーカイブひもとき-blue?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/%E6%9D%A1%E4%BE%8Bweb%E3%82%A2%E3%83%BC%E3%82%AB%E3%82%A4%E3%83%96%E3%81%B2%E3%82%82%E3%81%A8%E3%81%8D/jinelbknfeiibednmnelkmiggmafhoao)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## 🌟 主な機能

すべての機能は、ツールバーのポップアップ画面や詳細設定画面（オプション）から個別にオン・オフできます。

### 1. 読みやすく整える
1. **横書き表記変換 (`js/horizontal.js`)**
   * 漢数字による条文番号や引用表記を、実務に適した「算用数字（全角）」に動的変換します。
   * 例：`第七十七条の三十五の七` ➔ `第７７条の３５の７`
   * 号の見出しを半角カッコ書きに変換します。例：`一` ➔ `(1)`
2. **括弧書きの薄字化 (`js/dim.js`)**
   * 本文内の補足や例外規定を表す括弧書き（`（...）`）を自動検出し、テキストを薄字（グレー）化します。入れ子括弧にも対応。
3. **接続詞の色分け (`js/conjunction.js`)**
   * 法制執務における接続詞の階層構造（並列：並びに／及び、選択：又は／若しくは）を検知し、大・小の階層に合わせて色・太字・下線で視覚化します。
4. **正しい字下げレイアウト補正 (`js/indent.js`)**
   * 自治体ごとに表記揺れのある条・項・号・号細分（ア〜オ）のインデントを、国の法制執務基準（1行目全角下げ、2行目以降ぶら下げ）に合うよう自動計算・適用します。元から整っている自治体では二重字下げを行いません。
5. **読書環境（タイポグラフィ）カスタマイズ (`js/utils.js`)**
   * 文字サイズ（小・標準・中・大）、行間（標準・広め・かなり広め）、フォント（BIZ UD等幅ゴシック、BIZ UD等幅明朝等）を自由に調整できます。

### 2. その場で確かめる（3大参照プレビュー）
6. **参照条文ポップアップ (`js/refer_popup.js`)**
   * 本文内の「第〇条」や「前項」「次の各号」などの自条例内リンクにホバーすると、該当条文を吹き出しでプレビュー表示します。ポップアップの1行目に「第４条第１項第４号」などの条項号名を明示。自治体DBの誤リンクも自動バイパスします。
7. **同一自治体の別例規リンク＆プレビュー (`js/related_reiki.js`)**
   * 本文中に登場する他の条例・規則・規程・館則・規約などの言及を自動検出し、ホバーで同一オリジンのSolr APIから該当条文を取得してプレビュー表示します。単独の例規名はワンクリックでその例規全文へ直接ジャンプ可能。
8. **国の引用法令スマートプレビュー (`js/external_law.js`)**
   * 「地方自治法」「建築基準法」など、条例内で引用されている国の法律・政省令を自動検出。デジタル庁公式「e-Gov法令API (v2)」と連携し、該当条文・項・号までピンポイントでプレビューします。単独法令名は公式e-Govページを別タブで開きます。
9. **定義語ホバー辞書＆サイドパネル (`js/definition.js`)**
   * 条例内で定義されている語（例: `「道路」とは、...をいう。`）を本則から検知して下線を付与し、ホバー時に定義条文をポップアップ辞書として表示。右端ボタンから定義語一覧サイドパネルも利用できます。

### 3. 迷わず探せる
10. **クイック条文ジャンプバー (`js/jump_toc.js`)**
    * 画面最上部ヘッダーに検索窓を常設。条番号を入力するだけで目的の条文へスムーズスクロール＆ハイライト。「J」キーのショートカットや前条/次条（◀ / ▶）ステップ移動に対応。
11. **スマート目次＆Scrollspy連動 (`js/jump_toc.js`)**
    * 左サイドバーのメタ情報をコンパクトに折りたたみ、条文目次を常時展開。画面のスクロール位置に合わせて現在読んでいる条文が自動で追従ハイライトされます。

---

## 🚀 インストール方法

本拡張機能は **Chrome ウェブストア** で公式に公開されています。通常のご利用には、自動更新されるウェブストア版のインストールを推奨します。

👉 **[Chrome ウェブストア - 条例Webアーカイブひもとき](https://chromewebstore.google.com/detail/%E6%9D%A1%E4%BE%8Bweb%E3%82%A2%E3%83%BC%E3%82%AB%E3%82%A4%E3%83%96%E3%81%B2%E3%82%82%E3%81%A8%E3%81%8D/jinelbknfeiibednmnelkmiggmafhoao)**

---

### 🛠️ ソースコードからの手動インストール（開発者・テスト向け）

本リポジトリのソースコードから直接ローカルに読み込んでテストや開発を行いたい場合は、以下の手順に従ってください。

1. 本リポジトリを `git clone` または ZIP ダウンロードして展開します。
2. Google Chrome を起動し、アドレスバーに `chrome://extensions/` を入力して拡張機能管理画面を開きます。
3. 画面右上にある **「デベロッパー モード」** トグルをオンにします。
4. 画面左上に表示される **「パッケージ化されていない拡張機能を読み込む」** ボタンをクリックします。
5. 本プロジェクトのルートディレクトリ（展開したフォルダ）を選択して読み込みます。
6. インストール完了後、条例Webアーカイブデータベースの条例表示ページを開くと、自動的に拡張機能が有効になります。

---

## 📁 ディレクトリ構造とコンポーネント

```text
jorei-layout-changes/
├── manifest.json       # 拡張機能の設定ファイル (Manifest V3, v1.3.2)
├── popup.html          # 設定変更用ポップアップUI (Material 3 グリッド様式)
├── options.html        # 詳細設定画面UI (カラーピッカー・タイポグラフィプレビュー)
├── README.md           # 本ファイル (ユーザー向け説明書)
├── CHROMEWEBSTORE.md   # Chrome Web Store掲載情報・権限申告・リリースチェックリスト
├── PRIVACY.md          # プライバシーポリシー
├── css/
│   ├── style.css       # 条例表示ページ用カスタムCSS
│   ├── popup.css       # 設定ポップアップ用CSS
│   └── options.css     # 詳細設定画面用CSS
├── js/
│   ├── content.js      # 監視と制御フローを統括するメインスクリプト
│   ├── background.js   # サービスワーカー (インストール監視)
│   ├── utils.js        # 共通ヘルパー (漢数字変換・チャンク実行・DOM取得・ポップアップ共通基盤)
│   ├── horizontal.js   # 漢数字から算用数字への横書き表記変換
│   ├── half_to_full.js # 半角英数字・半角括弧の全角化 (号見出しの半角は保護)
│   ├── dim.js          # カッコ書き部分の薄字化
│   ├── conjunction.js  # 接続詞の階層別色分けハイライト
│   ├── refer_popup.js  # 参照条文のポップアッププレビュー処理 (条項号名表示対応)
│   ├── external_law.js # 国の引用法令スマートプレビュー (e-Gov法令API v2連携)
│   ├── related_reiki.js# 同一自治体の別例規プレビュー＆直接リンク (Solr API連携)
│   ├── definition.js   # 定義語のスキャン抽出、出典解決、ホバー辞書、サイドパネル
│   ├── indent.js       # 字下げレイアウト・マージン調整補正
│   ├── jump_toc.js     # クイック条文ジャンプ＆スマート目次 (Scrollspy連動)
│   ├── popup.js        # ポップアップUIのイベント制御
│   └── options.js      # 詳細設定画面のイベント制御
├── icons/              # 拡張機能アイコン画像一式 (16, 48, 128)
├── assets/             # プロモーションタイルの原本 SVG
├── scripts/            # アイコン・タイルの PNG 生成スクリプト
└── tests/              # 自動テスト (npm test)
```

---

## 🛠️ 開発者向け情報 (Developer Guidance)

```bash
npm install              # 開発用依存（jsdom, sharp）の導入
npm test                 # 自動テスト一式
npm run package          # 配信用 ZIP の生成
npm run generate-icons   # icons/icon.svg からアイコン PNG を生成
npm run generate-promo   # assets/promo_*.svg からプロモーションタイル PNG を生成
```

*   **[CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)**: Chrome Web Store 公開用データ、権限（`storage`, ホスト権限）の英文申告理由、リリースチェックリスト。

---

## ⚙️ 制御フロー

拡張機能の起動および実行の流れは、`js/content.js` の `handleDynamicContent` 関数を起点とするリアクティブ設計となっています。

```mermaid
graph TD
    A[ページロード / URL遷移 / DOM更新] -->|MutationObserver / Navigation| B(content.js: handleDynamicContent)
    B --> C{条例本文コンテナ特定 getLawBody}
    C -->|見つからない| D[待機]
    C -->|特定完了| E[本番適用プロセス開始]
    E --> F[横書き表記変換 horizontal.js]
    E --> G[半角全角変換 half_to_full.js]
    E --> H[国の引用法令プレビュー external_law.js]
    E --> I[同一自治体の別例規プレビュー related_reiki.js]
    E --> J[括弧薄字化 dim.js]
    E --> K[接続詞色分け conjunction.js]
    E --> L[定義語抽出 & ハイライト definition.js]
    E --> M[正しい字下げ indent.js]
    E --> N[参照リンク監視 & ポップアップ refer_popup.js]
    E --> O[条文ジャンプ & スマート目次 jump_toc.js]
```

### キャッシュと非同期実行
長大な条例（数千要素）でも画面がフリーズしないよう、すべての重い処理は `js/utils.js` の `runTaskInChunksPromise` により非同期（requestIdleCallback / setTimeout）で分割処理されます。また、定義語やレイアウト設定はタブを切り替えても安全に保持されるよう、SPA遷移時に適切なクリーンアップ処理（キャッシュクリア）が行われます。

---

## 📄 ライセンス (License)

本拡張機能は **[MITライセンス](LICENSE)** の下でオープンソースとして公開されています。

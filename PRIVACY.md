# Privacy Policy for Ordinance Web Archive Himotoki (条例Webアーカイブひもとき)

*Last Updated: December 31, 2026 / 最終更新日: 2026年12月31日*

English version follows the Japanese version. (日本語版の後に英語版が続きます)

---

## 日本語版 (Japanese)

本プライバシーポリシーは、「条例Webアーカイブひもとき」（以下「本拡張機能」）におけるユーザー情報の取り扱いについて説明するものです。

### 1. 個人情報の収集および送信について
本拡張機能は、ユーザーの個人情報、閲覧履歴、入力内容、その他いかなるデータも収集しません。開発者のサーバーへ送信されるデータもありません。本拡張機能の動作は、第3項に書いた公開データの取得（条例Webアーカイブデータベースと e-Gov法令APIへの問い合わせ）を除き、すべてユーザーのブラウザ内で完結します。

### 2. 使用する権限およびデータ同期について
本拡張機能は以下の権限およびAPIを使用します。これらはすべて本拡張機能の機能提供のみを目的としており、その他の目的には使用されません。

*   **`storage` (chrome.storage.sync)**
    *   **目的**: ユーザーが設定画面（オプションページ）で切り替えた各機能のON/OFF状態（例：横書き変換の有効化、括弧薄字化の有効化など）を保持および同期するため。
    *   **お気に入り**: 「☆ お気に入り」で登録した例規（例規のID・題名・自治体名・登録日時。最大300件）も、他の端末でも使えるよう `chrome.storage.sync` に保存します。ポップアップの ☆ で外せます。
    *   **同期の仕組み**: 設定データとお気に入りは、ブラウザの同期機能（`chrome.storage.sync`）で同期されます。データは、ユーザーがサインインしているブラウザの提供会社（Microsoft Edge では Microsoft、Google Chrome では Google）のサーバーを介して他の端末へ届き、開発者がこれにアクセスすることはありません。ブラウザの同期をオフにしている場合は、端末の中にだけ保存されます。
*   **`storage` (chrome.storage.local)**
    *   **目的**: 「条文比較表」で比べるために選んだ例規（例規のID・題名・自治体名。最大8件）を、検索結果や他のタブとの間で保持するため。この情報はユーザーの端末の中にだけ保存され、同期も外部への送信もされません。「空にする」で消せます。

### 3. 法令・条例データの処理および外部API通信について
本拡張機能は、ユーザーが閲覧している 条例Webアーカイブデータベース（`jorei.slis.doshisha.ac.jp`）のウェブページ上で動作します。表示されている条例文書のテキスト解析（漢数字の算用数字への変換、定義語の抽出、字下げ補正など）は原則としてすべてローカル（ユーザーの端末上）で実行されます。

本文中で言及された同じ自治体の別の例規のプレビュー、条例の「規則で定める」から委任先の規則を出す機能（押したときのみ）、親の条例の定義語の読み込み（ボタンを押したときのみ）、「条文比較表」（比較表を開いたとき、比較表の画面で例規を検索して足したときのみ）、およびポップアップからお気に入りの例規を開くとき（その例規の最新の版を確かめるため）では、閲覧中のサイトと同じ条例Webアーカイブデータベース（`jorei.slis.doshisha.ac.jp`）から公開されている例規の本文や検索結果を取得します。送るのは取得したい例規の名称またはID（委任先の規則を探すときは、閲覧中の条例の題名と自治体）、比較表の画面でユーザーが入力した検索語（例規の題名・自治体名）だけで、ユーザーの個人情報や閲覧履歴は含みません。

ツールバーのポップアップを開いたとき、今のタブが条例Webアーカイブデータベースの例規のページであれば、その例規のID・題名・自治体名をページから読み取り、「開いている例規」として表示します（端末内で行い、外部へは送りません）。ポップアップの欄で Enter を押したときは、入力した語を含む条例Webアーカイブデータベースの検索結果のページ（`/search?simple=…`）を新しいタブで開きます。入力した語は、開いたページの URL として条例Webアーカイブデータベースに届きます（お気に入りの絞り込みは端末内で行います）。

また、「国の引用法令プレビュー」機能が有効な場合、ユーザーが条例本文中の国の法律（例: 地方自治法、建築基準法等）の引用リンクにマウスを乗せた際に限り、該当する条文データを取得するためにデジタル庁の公式**「e-Gov法令API」（`https://laws.e-gov.go.jp/`）**へ公開データのGETリクエストを送信します。この通信において、ユーザーの個人情報、端末情報、閲覧履歴、Cookie、認証情報などが送信・収集されることは一切ありません。

### 4. お問い合わせ
本プライバシーポリシーまたは本拡張機能に関するご質問は、開発者のGitHubリポジトリのIssue等を通じてご連絡ください。

---

## English Version (English)

This privacy policy explains how "Ordinance Web Archive Himotoki" (hereinafter "the Extension") handles user information.

### 1. Collection and Transmission of Personal Information
The Extension does not collect or track any user personal information, browsing history, inputs, or other private data, and sends nothing to the developer's servers. Apart from retrieving public data as described in Section 3 (requests to the Ordinance Web Archive DB and the e-Gov Law API), everything runs inside the user's browser.

### 2. Permissions Used and Data Synchronization
The Extension uses the following permissions and APIs. These are used solely to provide the Extension's features and not for any other purposes:

*   **`storage` (chrome.storage.sync)**
    *   **Purpose**: To save and synchronize the user's preferences and feature ON/OFF settings (e.g., enabling horizontal conversion, enabling parenthesis dimming) set on the options page.
    *   **Favorites**: Ordinances the user stars with "☆ お気に入り" (ordinance ID, title, municipality and the time added; up to 300) are also saved in `chrome.storage.sync` so they are available on the user's other devices. They can be removed with the star in the popup.
    *   **Sync Mechanism**: Settings data and favorites are synchronized using the browser's sync feature (`chrome.storage.sync`). The data reaches the user's other devices through the servers of the browser vendor the user is signed in to (Microsoft for Microsoft Edge, Google for Google Chrome), and the developer has no access to it. If browser sync is turned off, the data stays on the device.
*   **`storage` (chrome.storage.local)**
    *   **Purpose**: To keep the ordinances the user selected for the "Provision Comparison Table" (ordinance ID, title and municipality; up to 8) across search result pages and tabs. This data stays on the user's device only; it is neither synchronized nor transmitted. It can be cleared with the "空にする" (Clear) button.

### 3. Processing of Legal Data and External API Requests
The Extension operates on the official Ordinance Web Archive DB webpages (`jorei.slis.doshisha.ac.jp`). Text processing of the displayed documents is performed locally on the user's device.

Previews of other ordinances of the same municipality, showing the rule that receives a delegation such as "規則で定める" (only when the user presses it), loading definitions from the parent ordinance (only when the user presses the button), the "Provision Comparison Table" (only when the user opens it, or searches for and adds an ordinance on the comparison page), and opening a favorite from the popup (to find the latest version of that ordinance) retrieve public ordinance texts or search results from the same Ordinance Web Archive DB (`jorei.slis.doshisha.ac.jp`) the user is viewing. Only the name or ID of the ordinance to retrieve (to find the delegated rules, the title and municipality of the ordinance being viewed), and the search words the user types on the comparison page (ordinance titles and municipality names), are sent; no personal data or browsing history is included.

When the toolbar popup is opened and the current tab is an ordinance page of the Ordinance Web Archive DB, the popup reads that ordinance's ID, title and municipality from the page to show it as "開いている例規" (the ordinance being viewed); this happens on the device and nothing is sent. When the user presses Enter in the popup's input box, the Extension opens the Ordinance Web Archive DB's search results page for the typed words (`/search?simple=…`) in a new tab, so the typed words reach that site as part of the page URL (filtering the favorites list by those words is done on the device).

When the "National Law Preview" feature is enabled, upon hovering over a national statutory reference (e.g., Local Autonomy Act, Building Standards Act), the Extension sends a GET request to Japan Digital Agency's official **e-Gov Law API (`https://laws.e-gov.go.jp/`)** solely to retrieve the relevant public statutory provisions. No personal data, browsing history, cookies, or identifiers are transmitted or stored during this process.

### 4. Contact
For any questions regarding this privacy policy or the Extension, please reach out via GitHub Issues of the repository.

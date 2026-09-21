# Privacy Policy for Ordinance Web Archive Himotoki (条例Webアーカイブひもとき)

*Last Updated: September 18, 2026 / 最終更新日: 2026年9月18日*

English version follows the Japanese version. (日本語版の後に英語版が続きます)

---

## 日本語版 (Japanese)

本プライバシーポリシーは、「条例Webアーカイブひもとき」（以下「本拡張機能」）におけるユーザー情報の取り扱いについて説明するものです。

### 1. 個人情報の収集および送信について
本拡張機能は、ユーザーの個人情報、閲覧履歴、入力内容、その他いかなるデータも収集しません。また、外部のサーバーへの送信や収集も一切行いません。本拡張機能の動作はすべてユーザーのローカルブラウザ内で完結します。

### 2. 使用する権限およびデータ同期について
本拡張機能は以下の権限およびAPIを使用します。これらはすべて本拡張機能の機能提供のみを目的としており、その他の目的には使用されません。

*   **`storage` (chrome.storage.sync)**
    *   **目的**: ユーザーが設定画面（オプションページ）で切り替えた各機能のON/OFF状態（例：横書き変換の有効化、括弧薄字化の有効化など）を保持および同期するため。
    *   **同期の仕組み**: 設定データは Google アカウントの同期機能（`chrome.storage.sync`）を利用して同期されるため、データは Google の安全なインフラを介してのみ処理され、開発者を含む第三者がこれにアクセスすることはありません。

### 3. 法令・条例データの処理および外部API通信について
本拡張機能は、ユーザーが閲覧している 条例Webアーカイブデータベース（`jorei.slis.doshisha.ac.jp`）のウェブページ上で動作します。表示されている条例文書のテキスト解析（漢数字の算用数字への変換、定義語の抽出、字下げ補正など）は原則としてすべてローカル（ユーザーの端末上）で実行されます。

ただし、「国の引用法令プレビュー」機能が有効な場合、ユーザーが条例本文中の国の法律（例: 地方自治法、建築基準法等）の引用リンクにマウスを乗せた際に限り、該当する条文データを取得するためにデジタル庁の公式**「e-Gov法令API」（`https://laws.e-gov.go.jp/`）**へ公開データのGETリクエストを送信します。この通信において、ユーザーの個人情報、端末情報、閲覧履歴、Cookie、認証情報などが送信・収集されることは一切ありません。

### 4. お問い合わせ
本プライバシーポリシーまたは本拡張機能に関するご質問は、開発者のGitHubリポジトリのIssue等を通じてご連絡ください。

---

## English Version (English)

This privacy policy explains how "Ordinance Web Archive Himotoki" (hereinafter "the Extension") handles user information.

### 1. Collection and Transmission of Personal Information
The Extension does not collect, track, or transmit any user personal information, browsing history, inputs, or other private data.

### 2. Permissions Used and Data Synchronization
The Extension uses the following permissions and APIs. These are used solely to provide the Extension's features and not for any other purposes:

*   **`storage` (chrome.storage.sync)**
    *   **Purpose**: To save and synchronize the user's preferences and feature ON/OFF settings (e.g., enabling horizontal conversion, enabling parenthesis dimming) set on the options page.
    *   **Sync Mechanism**: Settings data is synchronized using Google's account sync feature (`chrome.storage.sync`). The data is processed only through Google's secure infrastructure, and no third party, including the developer, has access to it.

### 3. Processing of Legal Data and External API Requests
The Extension operates on the official Ordinance Web Archive DB webpages (`jorei.slis.doshisha.ac.jp`). Text processing of the displayed documents is performed locally on the user's device.

When the "National Law Preview" feature is enabled, upon hovering over a national statutory reference (e.g., Local Autonomy Act, Building Standards Act), the Extension sends a GET request to Japan Digital Agency's official **e-Gov Law API (`https://laws.e-gov.go.jp/`)** solely to retrieve the relevant public statutory provisions. No personal data, browsing history, cookies, or identifiers are transmitted or stored during this process.

### 4. Contact
For any questions regarding this privacy policy or the Extension, please reach out via GitHub Issues of the repository.

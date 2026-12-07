/**
 * quick_toggle.js
 *
 * ヘッダー（条文ジャンプの入力欄の左隣）に置く、表示の切り替えボタンの組。
 * 算用数字・括弧の薄字化・接続詞の色分け・定義語の下線と、参照元の逆引きを、
 * ポップアップや詳細設定を開かずにその場でオン・オフする（e-Gov法令ひもときと同じ並び・見た目）。
 * 設定「切り替えボタン」（quickToggle）でボタンの組ごと出さないようにできる。
 *
 * 押したときは設定を chrome.storage.sync に保存するだけにし、反映は content.js の
 * storage.onChanged → handleSettingsUpdate に任せる（ポップアップから切り替えたときと経路を分けない。
 * 他のタブの条例ページにも同じく反映される）。
 */

window.egovExt = window.egovExt || {};

(function(ext) {

  const GROUP_ID = 'egov-ext-quick-toggles';

  /**
   * 並べる機能。key は ext.settings のキー。groupStart の前には細い仕切りを入れる
   * （表示を整える4つと、参照のつながりを見せる1つを分ける）。
   * secondary の付いたもの（と、その前の仕切り）は、画面の幅が足りないときに先に隠す
   * desc はマウスを乗せたときの説明（何をするか）
   * @type {ReadonlyArray<{key: string, label: string, name: string, desc: string, groupStart?: boolean, secondary?: boolean}>}
   */
  ext.QUICK_TOGGLE_ITEMS = Object.freeze([
    { key: 'horizontal', label: '算用数字', name: '横書き表記変換（漢数字を算用数字に）',
      desc: '漢数字を算用数字にして横書きで読みやすくします（第十二条 → 第１２条）' },
    { key: 'dim', label: '括弧', name: '括弧書きの薄字化',
      desc: '括弧書きを薄い字にして、本筋の文を追いやすくします。入れ子の括弧は色分けします' },
    { key: 'conjunction', label: '接続詞', name: '接続詞の色分け',
      desc: '「及び・並びに」「又は・若しくは」を段階ごとに色分けし、文の切れ目を見やすくします' },
    { key: 'definition', label: '定義語', name: '定義語の下線とホバー辞書',
      desc: 'この例規で定義された語に点線を引きます。マウスを乗せると意味が出ます' },
    { key: 'backref', label: '参照元', name: '参照元の逆引き（条・項・号の左の「↩」）', groupStart: true, secondary: true, requires: 'popup',
      desc: 'その条・項・号を参照している箇所の数を行の左に「↩3」と出します。押すと参照元の一覧が出ます' }
  ]);

  /**
   * ほかの機能がオンでないと働かない機能の、使えない理由（requires のキーごと）。
   * 参照元の逆引きは「参照条文ポップ」が見つけた例規内参照を材料にするので、それがオフだと何も出ない。
   * 以前はボタンがオンに見えたまま何も起きなかった
   */
  const REQUIREMENT_LABELS = Object.freeze({
    popup: '参照条文ポップ'
  });

  /**
   * いまの設定で、その機能が働かない理由（働くなら null）
   * @param {Object} item
   * @param {Object} settings
   * @returns {string|null}
   */
  function unavailableReason(item, settings) {
    if (!item || !item.requires || !settings || settings[item.requires]) return null;
    const label = REQUIREMENT_LABELS[item.requires] || item.requires;
    return `「${label}」がオフのため使えません（ツールバーのアイコンから「${label}」をオンにしてください）`;
  }
  ext.quickToggleUnavailableReason = (key, settings) =>
    unavailableReason(ext.QUICK_TOGGLE_ITEMS.find(i => i.key === key), settings || ext.settings);

  /**
   * ボタンの見た目（オン・オフ）を設定に合わせる
   * @param {HTMLElement} group
   * @param {Object} settings
   */
  function renderGroup(group, settings) {
    group.querySelectorAll('.egov-ext-quick-btn').forEach(btn => {
      const item = ext.QUICK_TOGGLE_ITEMS.find(i => i.key === btn.dataset.key);
      const on = !!(settings && settings[btn.dataset.key]);
      const reason = unavailableReason(item, settings);
      btn.classList.toggle('is-on', on && !reason);
      btn.classList.toggle('is-unavailable', !!reason);
      btn.setAttribute('aria-pressed', on && !reason ? 'true' : 'false');
      const desc = item ? `${item.name}\n${item.desc}` : '';
      if (reason) {
        btn.setAttribute('aria-disabled', 'true');
        ext.setHint(btn, `${desc}\n${reason}`);
      } else {
        btn.removeAttribute('aria-disabled');
        ext.setHint(btn, `${desc}\nいまは${on ? 'オン（押すとオフ）' : 'オフ（押すとオン）'}`);
      }
    });
  }

  /** 続けて押されても、保存が前の保存を追い越さないよう順に並べる */
  let toggleQueue = Promise.resolve();

  /**
   * 1つの機能を切り替えて保存する。保存した値は、ほかのタブ・ポップアップで変えた設定の上に重ねる
   * （このタブの ext.settings が古いまま上書きしないように、保存されている値を読み直す）
   * @param {string} key
   */
  async function applyToggle(key) {
    let base = Object.assign({}, ext.settings);
    try {
      const result = await chrome.storage.sync.get('egovSettings');
      if (result && result.egovSettings) base = Object.assign({}, base, result.egovSettings);
    } catch (e) {
      console.debug('egov-ext: 設定の読み込みに失敗しました（このタブの設定を使います）:', e);
    }
    const next = Object.assign({}, base, { [key]: !base[key] });
    const group = document.getElementById(GROUP_ID);
    if (group) renderGroup(group, next);
    try {
      await chrome.storage.sync.set({ egovSettings: next });
    } catch (e) {
      console.error('egov-ext: 設定の保存に失敗しました:', e);
      if (group) renderGroup(group, ext.settings);
    }
  }

  /**
   * ボタンが押されたら、その機能を切り替える
   * @param {MouseEvent} e
   */
  function handleClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    // 使えないとき（参照条文ポップがオフのときの「参照元」）は切り替えない。理由はボタンの説明（ext.setHint）に出している
    if (e.currentTarget.getAttribute('aria-disabled') === 'true') return;
    toggleQueue = toggleQueue.then(() => applyToggle(key), () => applyToggle(key));
  }

  /**
   * 切り替えボタンの組を置く（既にあれば見た目を今の設定に合わせるだけ）。
   * 条文ジャンプの入力欄があればその左隣、無ければヘッダー右側の並びの先頭に置く
   */
  ext.setupQuickToggles = function() {
    if (!ext.settings || !ext.settings.global || !ext.settings.quickToggle ||
        !(ext.checkIfLawPage && ext.checkIfLawPage())) {
      ext.removeQuickToggles();
      return;
    }
    const navbarEnd = document.querySelector('nav.header.navbar .navbar-end');
    if (!navbarEnd) return;

    let group = document.getElementById(GROUP_ID);
    if (!group) {
      group = document.createElement('div');
      group.id = GROUP_ID;
      group.className = 'navbar-item egov-ext-quick-toggles-item';
      const inner = document.createElement('div');
      inner.className = 'egov-ext-quick-toggles';
      inner.setAttribute('role', 'group');
      inner.setAttribute('aria-label', '表示の切り替え');

      ext.QUICK_TOGGLE_ITEMS.forEach(item => {
        const tier = item.secondary ? ' egov-ext-quick-secondary' : '';
        if (item.groupStart) {
          const sep = document.createElement('span');
          sep.className = 'egov-ext-quick-sep' + tier;
          inner.appendChild(sep);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'egov-ext-quick-btn' + tier;
        btn.dataset.key = item.key;
        const dot = document.createElement('span');
        dot.className = 'egov-ext-quick-dot';
        btn.appendChild(dot);
        btn.appendChild(document.createTextNode(item.label));
        btn.addEventListener('click', handleClick);
        inner.appendChild(btn);
      });
      group.appendChild(inner);
    }

    // 条文ジャンプの入力欄は設定で付け外しされるので、そのたびに並びを確かめる
    const jump = document.getElementById('egov-ext-jump-container');
    if (jump && jump.parentNode === navbarEnd) {
      if (group.nextSibling !== jump) navbarEnd.insertBefore(group, jump);
    } else if (group.parentNode !== navbarEnd || navbarEnd.firstChild !== group) {
      navbarEnd.insertBefore(group, navbarEnd.firstChild);
    }
    renderGroup(group, ext.settings);
  };

  /**
   * 切り替えボタンの組を取り除く
   */
  ext.removeQuickToggles = function() {
    const group = document.getElementById(GROUP_ID);
    if (group) group.remove();
  };

})(window.egovExt);

const CARD_META = {
  1:  { rank: 1,  name: '달무티',   en: 'Dalmuti',      icon: '👑', bg: 'linear-gradient(155deg, #fff7d6 0%, #f5d278 100%)', accent: '#b45309', border: '#d97706', tier: 'royal' },
  2:  { rank: 2,  name: '대주교',   en: 'Archbishop',   icon: '⛪', bg: 'linear-gradient(155deg, #fff5eb 0%, #f6c794 100%)', accent: '#9a3412', border: '#c2410c', tier: 'royal' },
  3:  { rank: 3,  name: '시종장',   en: 'Earl Marshal', icon: '⚜️', bg: 'linear-gradient(155deg, #fff1f2 0%, #fda4af 100%)', accent: '#9f1239', border: '#be123c', tier: 'noble' },
  4:  { rank: 4,  name: '남작부인', en: 'Baroness',     icon: '💎', bg: 'linear-gradient(155deg, #fdf4ff 0%, #e9b8f9 100%)', accent: '#86198f', border: '#a21caf', tier: 'noble' },
  5:  { rank: 5,  name: '수녀원장', en: 'Abbess',       icon: '🕯️', bg: 'linear-gradient(155deg, #f5f3ff 0%, #c4b5fd 100%)', accent: '#5b21b6', border: '#6d28d9', tier: 'noble' },
  6:  { rank: 6,  name: '기사',     en: 'Knight',       icon: '🛡️', bg: 'linear-gradient(155deg, #eef2ff 0%, #a5b4fc 100%)', accent: '#3730a3', border: '#4338ca', tier: 'knight' },
  7:  { rank: 7,  name: '재봉사',   en: 'Seamstress',   icon: '🧵', bg: 'linear-gradient(155deg, #eff6ff 0%, #93c5fd 100%)', accent: '#1e40af', border: '#2563eb', tier: 'craft' },
  8:  { rank: 8,  name: '석공',     en: 'Mason',        icon: '🏰', bg: 'linear-gradient(155deg, #f0fdfa 0%, #99f6e4 100%)', accent: '#115e59', border: '#0f766e', tier: 'craft' },
  9:  { rank: 9,  name: '요리사',   en: 'Cook',         icon: '🍖', bg: 'linear-gradient(155deg, #f0fdf4 0%, #86efac 100%)', accent: '#166534', border: '#15803d', tier: 'craft' },
  10: { rank: 10, name: '양치기',   en: 'Shepherdess',  icon: '🐑', bg: 'linear-gradient(155deg, #f7fee7 0%, #bef264 100%)', accent: '#3f6212', border: '#4d7c0f', tier: 'common' },
  11: { rank: 11, name: '광부',     en: 'Stonecutter',  icon: '⛏️', bg: 'linear-gradient(155deg, #fafaf9 0%, #d6d3d1 100%)', accent: '#44403c', border: '#78716c', tier: 'common' },
  12: { rank: 12, name: '농노',     en: 'Peasant',      icon: '🌾', bg: 'linear-gradient(155deg, #f5f5f4 0%, #c7c2be 100%)', accent: '#292524', border: '#57534e', tier: 'common' },
  13: { rank: 13, name: '어릿광대', en: 'Jester',       icon: '🃏', bg: 'linear-gradient(155deg, #fff0f6 0%, #fecdd3 50%, #fef08a 100%)', accent: '#be123c', border: '#e11d48', tier: 'jester' },
};

function createCardElement(card, options = {}) {
  const { selected = false, small = false, interactive = false, badgeText = null } = options;
  const meta = CARD_META[card.rank] || CARD_META[12];
  const el = document.createElement('div');
  el.className = `dalmuti-card tier-${meta.tier}${selected ? ' selected' : ''}${small ? ' card-sm' : ''}${interactive ? ' interactive' : ''}`;
  el.dataset.cardId = card.id;
  el.dataset.rank = card.rank;
  el.style.background = meta.bg;
  el.style.borderColor = meta.border;
  el.style.setProperty('--card-accent', meta.accent);

  const rankLabel = card.rank === 13 ? '★' : String(card.rank);
  const subLabel = card.rank === 13 ? 'WILD' : `${card.rank}장`;

  el.innerHTML = `
    <div class="card-corner top-left">
      <span class="card-num">${rankLabel}</span>
    </div>
    <div class="card-body">
      <div class="card-emblem">${meta.icon}</div>
      <div class="card-name">${meta.name}</div>
      <div class="card-en">${subLabel}</div>
    </div>
    <div class="card-corner bottom-right">
      <span class="card-num">${rankLabel}</span>
    </div>
    ${badgeText ? `<span class="card-extra-badge">${badgeText}</span>` : ''}
  `;

  return el;
}

/**
 * Client-side play validator for instant UI feedback.
 */
function clientValidatePlay(hand, selectedIds, table, isReversed = false) {
  if (!selectedIds || selectedIds.length === 0) {
    return { valid: false, reason: '낼 카드를 선택하세요.' };
  }
  const handMap = new Map(hand.map((c) => [c.id, c]));
  const cards = selectedIds.map((id) => handMap.get(id)).filter(Boolean);
  if (cards.length !== selectedIds.length) {
    return { valid: false, reason: '유효하지 않은 선택입니다.' };
  }

  const normals = cards.filter((c) => c.rank !== 13);
  const jesters = cards.filter((c) => c.rank === 13);
  let playRank = 13;

  if (normals.length > 0) {
    playRank = normals[0].rank;
    if (normals.some((c) => c.rank !== playRank)) {
      return { valid: false, reason: '같은 숫자의 카드만 함께 낼 수 있습니다.' };
    }
  }

  const count = cards.length;
  if (table) {
    if (count !== table.count) {
      return { valid: false, reason: `${table.count}장을 선택해야 합니다. (현재 ${count}장)` };
    }
    if (playRank === 13) {
      return { valid: false, reason: '어릿광대 단독으로는 테이블의 카드를 이길 수 없습니다.' };
    }
    if (table.playRank !== 13) {
      if (!isReversed && playRank >= table.playRank) {
        return {
          valid: false,
          reason: `${table.playRank} ${CARD_META[table.playRank].name}보다 낮은 숫자를 내야 합니다.`,
        };
      }
      if (isReversed && playRank <= table.playRank) {
        return {
          valid: false,
          reason: `역전 모드! ${table.playRank} ${CARD_META[table.playRank].name}보다 높은 숫자를 내야 합니다.`,
        };
      }
    }
  }

  const jNote = jesters.length > 0 && playRank !== 13 ? ` (광대 ${jesters.length} 포함)` : '';
  return {
    valid: true,
    playRank,
    count,
    summary: `[${playRank === 13 ? '어릿광대' : `${playRank} ${CARD_META[playRank].name}`}] × ${count}장${jNote}`,
  };
}

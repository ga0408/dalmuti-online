const CARD_INFO = {
  1:  { rank: 1,  name: '달무티',   en: 'Dalmuti',     count: 1,  color: '#f5c542' },
  2:  { rank: 2,  name: '대주교',   en: 'Archbishop',  count: 2,  color: '#d97706' },
  3:  { rank: 3,  name: '시종장',   en: 'Earl Marshal',count: 3,  color: '#c2410c' },
  4:  { rank: 4,  name: '남작부인', en: 'Baroness',    count: 4,  color: '#be185d' },
  5:  { rank: 5,  name: '수녀원장', en: 'Abbess',      count: 5,  color: '#7e22ce' },
  6:  { rank: 6,  name: '기사',     en: 'Knight',      count: 6,  color: '#4338ca' },
  7:  { rank: 7,  name: '재봉사',   en: 'Seamstress',  count: 7,  color: '#1d4ed8' },
  8:  { rank: 8,  name: '석공',     en: 'Mason',       count: 8,  color: '#0f766e' },
  9:  { rank: 9,  name: '요리사',   en: 'Cook',        count: 9,  color: '#15803d' },
  10: { rank: 10, name: '양치기',   en: 'Shepherdess', count: 10, color: '#4d7c0f' },
  11: { rank: 11, name: '광부',     en: 'Stonecutter', count: 11, color: '#78716c' },
  12: { rank: 12, name: '농노',     en: 'Peasant',     count: 12, color: '#57534e' },
  13: { rank: 13, name: '어릿광대', en: 'Jester',      count: 2,  color: '#e11d48' },
};

const BOT_NAMES = [
  '아서 경',
  '엘리자베스',
  '발렌틴',
  '로잘린',
  '고드프리',
  '이솔데',
  '베네딕트',
  '클라라',
];

function getSeatRole(seatIndex, totalPlayers) {
  if (seatIndex === 0) {
    return { key: 'great_dalmuti', name: '위대한 달무티', shortName: '대달무티', emoji: '👑', tier: 1 };
  }
  if (seatIndex === 1 && totalPlayers >= 3) {
    return { key: 'lesser_dalmuti', name: '작은 달무티', shortName: '소달무티', emoji: '⚜️', tier: 2 };
  }
  if (seatIndex === totalPlayers - 1) {
    return { key: 'greater_peon', name: '위대한 농노', shortName: '대농노', emoji: '⛓️', tier: 5 };
  }
  if (seatIndex === totalPlayers - 2 && totalPlayers >= 4) {
    return { key: 'lesser_peon', name: '작은 농노', shortName: '소농노', emoji: '🪓', tier: 4 };
  }
  return { key: 'merchant', name: '평민', shortName: '평민', emoji: '🏘️', tier: 3 };
}

module.exports = {
  CARD_INFO,
  BOT_NAMES,
  getSeatRole,
};

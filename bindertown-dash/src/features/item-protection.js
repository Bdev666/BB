'use strict';
const HUB = require('../core/hub');

// Re-evaluate against live inventory at preview, batch and dispatch time.
module.exports = function blockedWhy(g, k, { gear = true } = {}) {
  const a = g.adapter;
  if (!a?.inv?.get(k)) return 'ไม่อยู่ในกระเป๋าแล้ว';
  if (a.locks?.has(k)) return 'ล็อกอยู่';
  if (g.marketPosting === k || a.bound?.has(k) || HUB.listingPending?.(g, k)) return 'ของผูกตัวหรือรอตลาดยืนยัน';
  if (HUB.bossHeld?.(g, k)) return 'เก็บของบอสหรือรอตรวจที่มาของดรอป';
  if (HUB.isKept?.(k, g)) return 'อยู่ในรายการเก็บไว้';
  if (gear && k.includes('#') && !HUB.safeToSalvage(k)) return 'มีของดีติดอยู่ (Inscription/Set/ตีบวก ฯลฯ)';
  return '';
};

import test from 'node:test';
import assert from 'node:assert/strict';
import { postNotice, statsNotices } from '../api/_push.js';

test('udgivet og klar til godkendelse giver en notifikation, andre skift gør ikke', () => {
  assert.match(postNotice({ id: 1, title: 'Nike', platform: 'tiktok', status: 'published' }, 'approved', 'chatgpt').title, /Udgivet på TikTok/);
  assert.match(postNotice({ id: 1, title: 'Nike', platform: 'tiktok', status: 'review' }, 'draft', 'claude').title, /godkendelse/);
  assert.equal(postNotice({ id: 1, title: 'Nike', status: 'review' }, 'review', 'claude'), null);
  assert.equal(postNotice({ id: 1, title: 'Nike', status: 'draft' }, null, 'claude'), null);
});

test('mål og milepæle for følgere', () => {
  const [goal] = statsNotices([{ platform: 'tiktok', followers: 1003 }], { tiktok: 980 }, { tiktok: 1000 });
  assert.match(goal.title, /Mål nået på TikTok/);
  const [ms] = statsNotices([{ platform: 'youtube', followers: 27 }], { youtube: 19 }, { youtube: 1000 });
  assert.match(ms.title, /rundede 25/);
  assert.equal(statsNotices([{ platform: 'youtube', followers: 24 }], { youtube: 19 }, {}).length, 0);
  assert.equal(statsNotices([{ platform: 'youtube', views: 900 }], {}, {}).length, 0);
});

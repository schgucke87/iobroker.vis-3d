import { describe, expect, it } from 'vitest';
import { actionState, notifyEnabledId, notifyInstance, statusNotification, notifyKeep, notifyStateId, notifyTime, parseNotifications, safeMediaUrl, unreadCount, DEFAULT_NOTIFY_ID } from './notifications';

describe('notifications', () => {
    it('reads the list, newest first, and drops what cannot be shown', () => {
        const raw = JSON.stringify([
            { id: 'a', ts: 100, text: 'alt' },
            { id: 'b', ts: 300, title: 'Tür', level: 'alarm', image: '/0_userdata.0/vis3d/notifications/b-image.jpg' },
            { id: 'c', ts: 200 }, // nothing to show
            { ts: 'x', text: 'no time' },
            'junk',
            { id: 'd', ts: 250, text: 'x', level: 'nonsense', video: 'javascript:alert(1)', url: 'javascript:alert(1)' },
        ]);
        const list = parseNotifications(raw);
        expect(list.map(n => n.id)).toEqual(['b', 'd', 'a']);
        expect(list[0].image).toBe('/0_userdata.0/vis3d/notifications/b-image.jpg');
        expect(list[1].level).toBeUndefined();
        expect(list[1].video).toBeUndefined();
        expect(list[1].url).toBeUndefined();
        expect(parseNotifications('kein json')).toEqual([]);
        expect(parseNotifications(undefined)).toEqual([]);
    });
    it('lets only harmless addresses through', () => {
        expect(safeMediaUrl('https://x.de/a.jpg', 'image')).toBe('https://x.de/a.jpg');
        expect(safeMediaUrl('data:image/jpeg;base64,AAAA', 'image')).toBe('data:image/jpeg;base64,AAAA');
        expect(safeMediaUrl('data:text/html,<b>', 'image')).toBeUndefined();
        expect(safeMediaUrl('data:image/png;base64,AA', 'video')).toBeUndefined();
        expect(safeMediaUrl('//evil.example/x', 'image')).toBeUndefined();
        expect(safeMediaUrl('javascript:alert(1)', 'link')).toBeUndefined();
        expect(safeMediaUrl('data:image/png;base64,AA', 'link')).toBeUndefined();
    });
    it('counts unread messages and limits the history', () => {
        const list = parseNotifications([{ ts: 1, text: 'a' }, { ts: 5, text: 'b' }, { ts: 9, text: 'c' }]);
        expect(unreadCount(list, 4)).toBe(2);
        expect(notifyKeep({})).toBe(20);
        expect(notifyKeep({ keep: 500 })).toBe(100);
        expect(notifyKeep({ keep: 0 })).toBe(1);
        expect(notifyStateId({ stateId: '  ' })).toBe(DEFAULT_NOTIFY_ID);
    });
    it('says how long ago', () => {
        const now = new Date(2026, 11, 20, 12, 0).getTime();
        expect(notifyTime(now - 20_000, now)).toBe('gerade eben');
        expect(notifyTime(now - 5 * 60000, now)).toBe('vor 5 Min.');
        expect(notifyTime(now - 3 * 3600000, now)).toBe('vor 3 Std.');
        expect(notifyTime(new Date(2026, 11, 19, 18, 5).getTime(), now)).toBe('gestern 18:05');
        expect(notifyTime(new Date(2026, 11, 2, 8, 30).getTime(), now)).toBe('2.12. 08:30');
    });
    it('builds the system status messages', () => {
        const p = { key: 'offline:hue.0.lampe', kind: 'offline' as const, title: 'Lampe', detail: 'Nicht erreichbar', room: 'Flur', since: 123 };
        expect(statusNotification(p)).toEqual({ title: 'Lampe', text: 'Nicht erreichbar · Flur', level: 'warn', icon: '📡', dedupe: 'status:offline:hue.0.lampe:123', since: 123 });
        expect(statusNotification({ ...p, kind: 'adapter' }).level).toBe('alarm');
        const solved = statusNotification(p, true);
        expect(solved).toMatchObject({ level: 'info', icon: '✅', dedupe: 'status-solved:offline:hue.0.lampe:123' });
        expect(solved.text).toContain('Wieder in Ordnung');
    });
    it('finds the instance and its switch', () => {
        expect(notifyInstance({})).toBe('vis-3d.0');
        expect(notifyInstance({ stateId: 'vis-3d.1.notifications.list' })).toBe('vis-3d.1');
        expect(notifyInstance({ stateId: '0_userdata.0.x' })).toBe('vis-3d.0');
        expect(notifyEnabledId({})).toBe('vis-3d.0.notifications.enabled');
    });
    it('reads quick actions and their state', () => {
        const [n] = parseNotifications([{ id: 'a', ts: 1000, title: 'Haustür', actions: [{ label: 'Öffnen', icon: '🔓', confirm: true, stateId: 'x.0.y' }, { label: '' }, 'junk'], validFor: 60 }]);
        // the browser does not need the datapoint: the adapter runs the action
        expect(n.actions).toEqual([{ label: 'Öffnen', icon: '🔓', confirm: true }]);
        expect(actionState(n, 1000 + 30_000)).toEqual({ kind: 'open', left: 30_000 });
        expect(actionState(n, 1000 + 61_000)).toEqual({ kind: 'expired' });
        const [done] = parseNotifications([{ id: 'a', ts: 1000, title: 'x', actions: [{ label: 'Öffnen' }], done: { action: 0, label: 'Öffnen', ts: 2000, by: 'iPhone' } }]);
        expect(actionState(done)).toEqual({ kind: 'done' });
        expect(done.done?.by).toBe('iPhone');
        expect(actionState(parseNotifications([{ ts: 1, text: 'ohne' }])[0])).toBeNull();
    });
});


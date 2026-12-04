import { describe, expect, it } from 'vitest';
import { browseQuery, cmdGeneralValue, coverUrl, favoriteIdStates, favoritesIn, lmsResult, lmsServerUrl, parseBrowse, playCommand, searchQueries } from './lms';
import { demoLmsQuery } from '../iobroker/demoPlayer';

describe('music server', () => {
    it('writes commands the way the adapter reads cmdGeneral', () => {
        const cmd = playCommand({ kind: 'album', id: '12', title: 'x' }, 'load')!;
        expect(cmd).toEqual(['playlistcontrol', 'cmd:load', 'album_id:12']);
        expect(cmdGeneralValue(cmd)).toBe('"playlistcontrol","cmd:load","album_id:12"');
        expect(JSON.parse(`[${cmdGeneralValue(cmd)}]`)).toEqual(cmd);
        expect(playCommand({ kind: 'favorite', id: '2.1', title: 'x' }, 'add')).toEqual(['favorites', 'playlist', 'add', 'item_id:2.1']);
        expect(playCommand({ kind: 'folder', id: '2', title: 'x' }, 'load')).toBeNull();
    });
    it('builds the queries', () => {
        expect(browseQuery('artists')).toEqual(['artists', 0, 100, 'tags:s']);
        expect(browseQuery({ open: { kind: 'artist', id: '4', title: '' } }, 100)).toEqual(['albums', 100, 100, 'artist_id:4', 'tags:ljaKy', 'sort:yearalbum']);
        expect(browseQuery({ open: { kind: 'playlist', id: '7', title: '' } })[0]).toBe('playlists');
        expect(searchQueries(' abba ')[1]).toContain('search:abba');
    });
    it('reads answers, plain or wrapped, and errors', () => {
        expect(lmsResult({ result: { count: 1 } })).toEqual({ count: 1 });
        expect(lmsResult({ count: 2 })).toEqual({ count: 2 });
        expect(() => lmsResult('error: Problem with Server request')).toThrow('Problem with Server request');
    });
    it('finds the server and builds cover addresses', () => {
        expect(lmsServerUrl({ server: '192.168.1.5', port: '9000' })).toBe('http://192.168.1.5:9000');
        expect(lmsServerUrl({ server: '0.0.0.0', port: 9000 }, 'http://lms:9002/music/123/cover.jpg')).toBe('http://lms:9002');
        expect(lmsServerUrl(null, 'nix')).toBeNull();
        const s = 'http://lms:9000';
        expect(coverUrl(s, { artwork_track_id: '55' })).toBe('http://lms:9000/music/55/cover_100x100_o');
        expect(coverUrl(s, { artwork_url: '/imageproxy/x/image.png' })).toBe('http://lms:9000/imageproxy/x/image.png');
        expect(coverUrl(s, { artwork_url: 'https://cdn/x.jpg', coverid: '1' })).toBe('https://cdn/x.jpg');
        expect(coverUrl(s, { coverid: '-1234' })).toBeUndefined();
    });
    it('parses lists of the (demo) server', () => {
        const artists = parseBrowse(demoLmsQuery(browseQuery('artists')), null);
        expect(artists.items[0]).toMatchObject({ kind: 'artist', title: 'The Velvet Pines' });
        const albums = parseBrowse(demoLmsQuery(browseQuery({ open: artists.items[0] })), null);
        expect(albums.items.map(a => a.title)).toEqual(['Lakeside Sessions', 'Pinewood']);
        const titles = parseBrowse(demoLmsQuery(browseQuery({ open: albums.items[0] })), null);
        expect(titles.items[0]).toMatchObject({ kind: 'track', title: '1. Morning Fog' });
        expect(titles.count).toBe(5);
        const paged = parseBrowse(demoLmsQuery(browseQuery('albums', 5, 100)), null);
        expect(paged.items.length).toBe(2);
        expect(paged.count).toBe(7);
    });
    it('lays out the favourites from the adapter datapoints (sub-levels by item id)', () => {
        const ids = ['squeezeboxrpc.0.Favorites.0.id', 'squeezeboxrpc.0.Favorites.2.id', 'squeezeboxrpc.0.Favorites.2-1.id', 'squeezeboxrpc.0.Favorites.2-0.id', 'squeezeboxrpc.0.Favorites.2.Name', 'squeezeboxrpc.1.Favorites.0.id'];
        const idStates = favoriteIdStates(ids, 'squeezeboxrpc.0');
        expect(idStates).toHaveLength(4);
        const v = (f: string, name: string, id: string, hasitems = 0) => ({ [`squeezeboxrpc.0.Favorites.${f}.Name`]: name, [`squeezeboxrpc.0.Favorites.${f}.id`]: id, [`squeezeboxrpc.0.Favorites.${f}.hasitems`]: hasitems });
        const values = { ...v('0', 'Radio', '0'), ...v('2', 'Ordner', '2', 1), ...v('2-0', 'A', '2.0'), ...v('2-1', 'B', '2.1') };
        expect(favoritesIn(values, idStates, '').map(f => [f.kind, f.title])).toEqual([['favorite', 'Radio'], ['folder', 'Ordner']]);
        expect(favoritesIn(values, idStates, '2').map(f => f.id)).toEqual(['2.0', '2.1']);
    });
});

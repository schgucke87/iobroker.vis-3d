import { describe, expect, it } from 'vitest';
import { freshUrl } from './CameraView';

describe('camera pictures', () => {
    it('adds a cache-busting parameter, keeping the query and dropping the fragment', () => {
        expect(freshUrl('http://cam/snap.jpg', 5)).toBe('http://cam/snap.jpg?_ts=5');
        expect(freshUrl('http://cam/snap.cgi?user=a', 5)).toBe('http://cam/snap.cgi?user=a&_ts=5');
        expect(freshUrl('http://cam/x#y', 5)).toBe('http://cam/x?_ts=5');
    });
});

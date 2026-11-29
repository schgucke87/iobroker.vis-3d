import { describe, expect, it } from 'vitest';
import { CULLED_LIGHTS } from './LightCulling';

describe('light culling', () => {
    it('finds the point light loop in three.js shaders (fails after a three.js update that changed it)', () => {
        expect(CULLED_LIGHTS).toContain('v3ok');
        expect(CULLED_LIGHTS.indexOf('v3ok')).toBeGreaterThan(CULLED_LIGHTS.indexOf('NUM_POINT_LIGHTS'));
    });
});

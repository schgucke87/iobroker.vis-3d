import { useEffect, useMemo, useRef, useState } from 'react';
import { Sky, Stars } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useWeather, WeatherEffects, type Shelter } from './Weather3D';
import type { Weather } from '../model/weather';
import type { ProjectStyle } from '../model/types';
import { applySnowOpacity, setSnowDaylight, snowMaterial, surfaceMaterial } from './textures';
import { daylight, DEFAULT_LOCATION, moonPhase, moonPosition, sunDirection, sunPosition, type MoonPhase, type SunPosition } from '../model/sun';
import { litFromForPhase, SkyBodies } from './SkyBodies';
import { useConnection } from '../iobroker/connect';
import { useQualitySettings } from '../ui/prefs';

interface LightSetup {
    hemiSky: string;
    hemiGround: string;
    hemi: number;
    sunColor: string;
    sun: number;
    sunPos: [number, number, number];
}

/** Fixed daylight, evening and night lighting; at night the house lamps are the main light. */

/** Height of the terrain: a plinth below the ground floor and the garden areas, which end at 0. */
export const GROUND_Y = -0.25;

const LIGHTS: Record<Exclude<ProjectStyle['sky'], 'auto'>, LightSetup> = {
    color: { hemiSky: '#ffffff', hemiGround: '#b8b0a0', hemi: 1.4, sunColor: '#ffffff', sun: 1.6, sunPos: [15, 25, 10] },
    day: { hemiSky: '#dbe9ff', hemiGround: '#b8b0a0', hemi: 1.3, sunColor: '#fff6e8', sun: 1.9, sunPos: [15, 25, 10] },
    sunset: { hemiSky: '#ffd7b0', hemiGround: '#6d5a58', hemi: 0.8, sunColor: '#ff9a5a', sun: 1.6, sunPos: [30, 6, 8] },
    night: { hemiSky: '#2a3656', hemiGround: '#151820', hemi: 0.35, sunColor: '#9fb3ff', sun: 0.25, sunPos: [-10, 25, -15] },
};

/** Location from ioBroker's system settings (or a default), and the sun position, updated every minute. */
export function useLiveSun(enabled: boolean): {
    sun: SunPosition;
    moon: SunPosition;
    phase: MoonPhase;
    location: { latitude: number; longitude: number };
    fromIoBroker: boolean;
    now: Date;
} {
    const backend = useConnection(s => s.backend);
    const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(null);
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        if (!enabled || !backend) return;
        let alive = true;
        void backend.getLocation().then(l => alive && setLocation(l));
        return () => {
            alive = false;
        };
    }, [enabled, backend]);
    useEffect(() => {
        if (!enabled) return;
        const t = setInterval(() => setNow(new Date()), 60000);
        return () => clearInterval(t);
    }, [enabled]);
    const loc = location ?? DEFAULT_LOCATION;
    return {
        sun: sunPosition(now, loc.latitude, loc.longitude),
        moon: moonPosition(now, loc.latitude, loc.longitude),
        phase: moonPhase(now),
        location: loc,
        fromIoBroker: !!location,
        now,
    };
}

/** Sky, ground and the global lights, following the project style (or the real time of day). */
export function Environment({
    style,
    groundOpacity = 1,
    shelter,
    snowCover = 0,
}: {
    style: ProjectStyle;
    groundOpacity?: number;
    shelter?: Shelter;
    /** Opacity of the lying snow, 0 = none (see useSnowCover / snowOpacity). */
    snowCover?: number;
}) {
    const shadowSize = useQualitySettings().shadowMapSize;
    // the moon phase is always the real one, also for the fixed sky presets
    const live = useLiveSun(true);
    const ground = useMemo(
        // the ground disc has UVs 0…1 over its 160 m diameter
        () => surfaceMaterial(style.groundMaterial, style.groundColor, 160, { roughness: 1 }),
        [style.groundMaterial, style.groundColor],
    );
    useEffect(() => () => ground.dispose(), [ground]);
    useEffect(() => {
        ground.transparent = groundOpacity < 1;
        ground.opacity = groundOpacity;
        ground.depthWrite = groundOpacity > 0.5;
        ground.needsUpdate = true;
    }, [ground, groundOpacity]);

    let l: LightSetup;
    let skySun: [number, number, number] | null = null;
    let night = false;
    let day = 1;
    let sunDisc: [number, number, number] | null = null;
    let moonDisc: [number, number, number] | null = null;
    let moonLitFrom: [number, number, number];
    const phase = live.phase;
    if (style.sky === 'auto') {
        const d = daylight(live.sun.altitude);
        const dir = sunDirection(live.sun, style.northAngle);
        const moonDir = sunDirection(live.moon, style.northAngle);
        const moonUp = live.moon.altitude > 0.02;
        // below the horizon the directional light is moonlight (from the moon, if it is up)
        const lightDir: [number, number, number] = live.sun.altitude > 0.02 ? dir : moonUp ? moonDir : [-0.3, 1, -0.5];
        l = { ...d, sunPos: [lightDir[0] * 40, lightDir[1] * 40, lightDir[2] * 40] };
        if (live.sun.altitude <= 0.02 && moonUp) {
            l.sun = Math.max(l.sun, 0.12 + 0.35 * phase.fraction);
            l.sunColor = '#a9bcff';
        }
        if (d.day > 0.05) skySun = [dir[0] * 100, Math.max(dir[1], -0.05) * 100, dir[2] * 100];
        night = d.day < 0.5;
        day = d.day;
        if (live.sun.altitude > -0.015) sunDisc = dir;
        if (live.moon.altitude > -0.015 && phase.fraction > 0.02) moonDisc = moonDir;
        moonLitFrom = dir;
    } else {
        l = LIGHTS[style.sky];
        if (style.sky === 'day') skySun = [15, 25, 10];
        if (style.sky === 'sunset') skySun = [30, 2, 8];
        night = style.sky === 'night';
        day = style.sky === 'night' ? 0 : style.sky === 'sunset' ? 0.6 : 1;
        if (skySun) sunDisc = norm(skySun);
        // fixed skies: the moon low above the house (seen from the usual camera), in the real phase
        const presetMoon = style.sky === 'night' ? norm([-0.62, 0.2, -0.76]) : style.sky === 'sunset' ? norm([-0.75, 0.16, -0.45]) : null;
        if (presetMoon && phase.fraction > 0.02) {
            moonDisc = presetMoon;
            if (style.sky === 'night') l = { ...l, sunPos: [presetMoon[0] * 40, presetMoon[1] * 40, presetMoon[2] * 40], sun: 0.1 + 0.3 * phase.fraction };
        }
        moonLitFrom = moonDisc ? litFromForPhase(moonDisc, phase.elongation, phase.waxing, style.northAngle) : [1, 0, 0];
    }

    // weather: clouds swallow the sun, an overcast sky turns grey, fog closes in
    const weather = useWeather(style);
    const flash = useRef(0);
    const clouds = weather?.clouds ?? 0;
    const gloom = weather ? Math.min(1, weather.rain * 0.6 + weather.snow * 0.3 + (weather.thunder ? 0.4 : 0)) : 0;
    if (weather) {
        l = {
            ...l,
            sun: l.sun * (1 - 0.85 * clouds),
            hemi: l.hemi * (1 - 0.25 * gloom),
            hemiSky: mix(l.hemiSky, '#c9cfd6', clouds * 0.7),
        };
    }
    // base light: fills in as the daylight goes, so the house stays visible at night
    const darkness = style.sky === 'color' ? 0 : 1 - day;
    const baseLight = style.nightLight * darkness;
    /** overall brightness of the scene, for things that are not lit by lights (snowflakes, rain, clouds) */
    const sceneLight = Math.min(1, day * (1 - 0.3 * clouds) + darkness * (0.1 + 0.6 * style.nightLight));
    const snowGlow = style.sky === 'color' ? 1 : day * (1 - 0.5 * clouds);
    useEffect(() => setSnowDaylight(snowGlow), [snowGlow]);
    const overcast = !!weather && style.sky !== 'color' && (clouds > 0.6 || gloom > 0.3);
    const skyColor = overcast ? overcastColor(clouds, gloom, day) : null;
    const fog = weather ? fogSetup(weather, skyColor ?? (style.sky === 'color' ? style.skyColor : '#c8ced6'), day) : null;
    const showStars = night && clouds < 0.5;
    const fogDensity = weather ? Math.max(weather.fog, weather.rain * 0.5, weather.snow * 0.6) : 0;
    const bodiesVisible = style.sky === 'color' ? 0 : Math.max(0, 1 - Math.pow(clouds, 1.4) * 1.1) * (1 - fogDensity) * (overcast ? 0 : 1);

    return (
        <>
            {style.sky === 'color' && <color attach="background" args={[style.skyColor]} />}
            {skyColor && <FlashBackground color={skyColor} flash={flash} />}
            {!skyColor && night && !skySun && <color attach="background" args={['#0b1020']} />}
            {!skyColor && skySun && (
                <Sky
                    distance={400}
                    sunPosition={skySun}
                    turbidity={(skySun[1] < 15 ? 9 : 6) + clouds * 12}
                    rayleigh={(skySun[1] < 15 ? 3 : 1.2) * (1 - clouds * 0.6)}
                    mieCoefficient={0.005 + clouds * 0.01}
                    mieDirectionalG={0.85}
                />
            )}
            {bodiesVisible > 0.02 && <SkyBodies sun={sunDisc} moon={moonDisc} moonLitFrom={moonLitFrom} day={day} visibility={Math.min(1, bodiesVisible)} />}
            {showStars && <Stars radius={250} depth={60} count={3000} factor={6} fade speed={0.3} />}
            {fog ? (
                <fog attach="fog" args={[fog.color, fog.near, fog.far]} />
            ) : (
                night && !skySun && <fog attach="fog" args={['#0b1020', 60, 220]} />
            )}
            {weather && <WeatherEffects weather={weather} northAngle={style.northAngle} shelter={shelter} light={sceneLight} onFlash={v => (flash.current = v)} />}
            {baseLight > 0.005 && (
                // cool, even base light (like moonlight and light from the surroundings)
                <>
                    <ambientLight color="#aebbd8" intensity={baseLight * 1.1} />
                    <hemisphereLight args={['#c4cfe6', '#3a3f4a', baseLight * 0.9]} />
                </>
            )}

            <hemisphereLight args={[l.hemiSky, l.hemiGround, l.hemi]} />
            <directionalLight
                position={l.sunPos}
                color={l.sunColor}
                intensity={l.sun}
                castShadow={l.sun > 0.05}
                // the key: a new map size needs a new shadow map
                key={shadowSize}
                shadow-mapSize={[shadowSize, shadowSize]}
                shadow-camera-left={-25}
                shadow-camera-right={25}
                shadow-camera-top={25}
                shadow-camera-bottom={-25}
                shadow-camera-far={120}
                shadow-bias={-0.0005}
            />
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, GROUND_Y, 0]} receiveShadow material={ground} userData={{ walkGround: true }}>
                <circleGeometry args={[80, 64]} />
            </mesh>
            {snowCover > 0 && groundOpacity >= 1 && <SnowCover opacity={snowCover} />}
        </>
    );
}

function norm(v: [number, number, number]): [number, number, number] {
    const n = Math.hypot(...v) || 1;
    return [v[0] / n, v[1] / n, v[2] / n];
}

const mix = (a: string, b: string, t: number) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), Math.min(1, Math.max(0, t))).getHexString();

/** Grey sky of an overcast day; darker in rain and at night. */
function overcastColor(clouds: number, gloom: number, day: number): string {
    const dayGrey = mix('#b7c3cf', '#7d858e', clouds * 0.4 + gloom * 0.6);
    return mix('#10141c', dayGrey, Math.min(1, day * 1.2));
}

/** Fog for fog weather, haze in rain and snow. */
function fogSetup(w: Weather, color: string, day: number): { color: string; near: number; far: number } | null {
    const density = Math.max(w.fog, w.rain * 0.45, w.snow * 0.6);
    if (density < 0.05) return null;
    const c = w.fog > 0.1 ? mix(mix('#0e1219', '#c9ced3', Math.min(1, day * 1.2)), color, 0.3) : color;
    return { color: c, near: 4 + (1 - density) * 30, far: 30 + (1 - density) * 170 };
}

/** Scene background that lights up with lightning. */
function FlashBackground({ color, flash }: { color: string; flash: { current: number } }) {
    const scene = useThree(s => s.scene);
    const base = useMemo(() => new THREE.Color(color), [color]);
    const bg = useMemo(() => new THREE.Color(color), []); // eslint-disable-line react-hooks/exhaustive-deps
    const white = useMemo(() => new THREE.Color('#e8ecff'), []);
    useEffect(() => {
        const prev = scene.background;
        scene.background = bg;
        return () => {
            scene.background = prev;
        };
    }, [scene, bg]);
    useFrame(() => bg.copy(base).lerp(white, flash.current * 0.6));
    return null;
}

/** Snow on the ground: a dusting lets the ground show through, deep snow covers it. */
function SnowCover({ opacity }: { opacity: number }) {
    const material = useMemo(() => snowMaterial(160), []);
    useEffect(() => () => material.dispose(), [material]);
    applySnowOpacity(material, opacity);
    return (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, GROUND_Y + 0.01, 0]} receiveShadow material={material} renderOrder={-1} userData={{ walkGround: true }}>
            <circleGeometry args={[80, 64]} />
        </mesh>
    );
}

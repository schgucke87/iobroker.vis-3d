import { describe, expect, it } from 'vitest';
import { applianceView, appliancePhase, formatEnd, formatRemaining, parseProgress, parseRemaining, programText } from './appliance';

const NOW = new Date(2026, 11, 9, 12, 0, 0).getTime();

describe('appliancePhase', () => {
    it('status texts (Home Connect, German, English)', () => {
        expect(appliancePhase('BSH.Common.EnumType.OperationState.Run', null)).toBe('run');
        expect(appliancePhase('BSH.Common.EnumType.OperationState.Finished', null)).toBe('done');
        expect(appliancePhase('BSH.Common.EnumType.OperationState.Ready', null)).toBe('off');
        expect(appliancePhase('BSH.Common.EnumType.OperationState.DelayedStart', null)).toBe('wait');
        expect(appliancePhase('BSH.Common.EnumType.OperationState.Pause', null)).toBe('pause');
        expect(appliancePhase('Hauptwäsche', null)).toBe('run');
        expect(appliancePhase('Programmende', null)).toBe('done');
        expect(appliancePhase('Aus', null)).toBe('off');
        expect(appliancePhase('In use', null)).toBe('run');
    });
    it('on/off and power', () => {
        expect(appliancePhase(true, null)).toBe('run');
        expect(appliancePhase(false, 600)).toBe('off');
        expect(appliancePhase(2.1, null)).toBe('off');
        expect(appliancePhase(1850, null)).toBe('run');
        expect(appliancePhase('12,5', null, 10)).toBe('run');
        expect(appliancePhase(8, null, 10)).toBe('off');
    });
    it('without status the remaining time decides', () => {
        expect(appliancePhase(undefined, 300)).toBe('run');
        expect(appliancePhase(undefined, 0)).toBe('off');
        expect(appliancePhase(undefined, null)).toBe('off');
    });
});

describe('parseRemaining', () => {
    it('numbers with unit', () => {
        expect(parseRemaining(75, 'min')).toBe(4500);
        expect(parseRemaining(75)).toBe(4500);
        expect(parseRemaining(4500, 's')).toBe(4500);
        expect(parseRemaining(1.5, 'h')).toBe(5400);
        expect(parseRemaining(4500, 'auto', NOW, 'homeconnect.0.123.programs.active.options.BSH_Common_Option_RemainingProgramTime')).toBe(4500);
        expect(parseRemaining(-3, 'min')).toBe(0);
    });
    it('end times', () => {
        expect(parseRemaining(NOW + 600000, 'auto', NOW)).toBe(600);
        expect(parseRemaining((NOW + 600000) / 1000, 'end', NOW)).toBe(600);
        expect(parseRemaining(new Date(NOW + 3600000).toISOString(), 'auto', NOW)).toBe(3600);
    });
    it('texts and arrays', () => {
        expect(parseRemaining('1:25')).toBe(5100);
        expect(parseRemaining('0:05:30')).toBe(330);
        expect(parseRemaining([1, 25])).toBe(5100);
        expect(parseRemaining('[0, 40]')).toBe(2400);
        expect(parseRemaining('PT1H5M')).toBe(3900);
        expect(parseRemaining('45 min')).toBe(2700);
        expect(parseRemaining('90 s')).toBe(90);
        expect(parseRemaining('2 h')).toBe(7200);
        expect(parseRemaining('')).toBeNull();
        expect(parseRemaining('unbekannt')).toBeNull();
    });
});

describe('formatting', () => {
    it('remaining', () => {
        expect(formatRemaining(30)).toBe('1 min');
        expect(formatRemaining(2700)).toBe('45 min');
        expect(formatRemaining(5100)).toBe('1:25 h');
        expect(formatRemaining(0)).toBe('0 min');
    });
    it('end', () => {
        expect(formatEnd(NOW + 5100000, NOW)).toBe('13:25');
        expect(formatEnd(NOW + 24 * 3600000, NOW)).toBe('Do 12:00');
    });
    it('progress and program', () => {
        expect(parseProgress(40)).toBe(0.4);
        expect(parseProgress('75 %')).toBe(0.75);
        expect(parseProgress(0.5)).toBe(0.5);
        expect(parseProgress(null)).toBeNull();
        expect(programText('LaundryCare.Washer.Program.Cotton')).toBe('Cotton');
        expect(programText('Baumwolle 40°')).toBe('Baumwolle 40°');
    });
});

describe('applianceView', () => {
    it('running with end time', () => {
        const v = applianceView({ remainingUnit: 'min' }, { status: 'Run', remaining: 85, progress: 40, program: 'Baumwolle' }, NOW);
        expect(v).toEqual({ phase: 'run', remaining: 5100, endsAt: NOW + 5100000, progress: 0.4, program: 'Baumwolle' });
    });
    it('finished: full progress, no remaining time', () => {
        const v = applianceView({}, { status: 'Finished', remaining: 0 }, NOW);
        expect(v.phase).toBe('done');
        expect(v.remaining).toBeNull();
        expect(v.progress).toBe(1);
    });
    it('off hides stale values', () => {
        const v = applianceView({}, { status: 3, remaining: 40, progress: 80 }, NOW);
        expect(v).toMatchObject({ phase: 'off', remaining: null, progress: null, endsAt: null });
    });
});

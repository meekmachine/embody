import { MathUtils, type DirectionalLight } from 'three';

type CharacterLight = 'key' | 'fill' | 'rim';
export type CharacterLightPlacement =
  Record<`${CharacterLight}LightAzimuthDegrees` | `${CharacterLight}LightElevationDegrees`, number> &
  Record<`${CharacterLight}LightColor`, string>;

// Preserve the original rig's direction and shadow camera distance.
const positions = {
  key: [4.5, 7.5, 6.2],
  fill: [-5.5, 4.2, 4.5],
  rim: [-3.5, 4.8, -5.4],
} as const;

function azimuth([x, , z]: readonly [number, number, number]) {
  return MathUtils.radToDeg(Math.atan2(x, z));
}

function elevation([x, y, z]: readonly [number, number, number]) {
  return MathUtils.radToDeg(Math.atan2(y, Math.hypot(x, z)));
}

export const DEFAULT_CHARACTER_LIGHT_PLACEMENT: CharacterLightPlacement = {
  keyLightAzimuthDegrees: azimuth(positions.key),
  keyLightElevationDegrees: elevation(positions.key),
  keyLightColor: '#fffbf4',
  fillLightAzimuthDegrees: azimuth(positions.fill),
  fillLightElevationDegrees: elevation(positions.fill),
  fillLightColor: '#e8f0ff',
  rimLightAzimuthDegrees: azimuth(positions.rim),
  rimLightElevationDegrees: elevation(positions.rim),
  rimLightColor: '#dde8ff',
};

export function normalizeCharacterLightPlacement(
  value: Partial<Record<keyof CharacterLightPlacement, unknown>>,
): CharacterLightPlacement {
  const defaults = DEFAULT_CHARACTER_LIGHT_PLACEMENT;
  const angle = (key: keyof CharacterLightPlacement & `${string}Degrees`, maximum: number) => {
    const input = value[key];
    return typeof input === 'number' && Number.isFinite(input) ? MathUtils.clamp(input, -maximum, maximum) : defaults[key];
  };
  const color = (key: keyof CharacterLightPlacement & `${string}Color`) => {
    const input = value[key];
    return typeof input === 'string' && input.length === 7 && /^#[0-9a-f]{6}$/i.test(input) ? input.toLowerCase() : defaults[key];
  };
  return {
    keyLightAzimuthDegrees: angle('keyLightAzimuthDegrees', 180),
    keyLightElevationDegrees: angle('keyLightElevationDegrees', 89),
    keyLightColor: color('keyLightColor'),
    fillLightAzimuthDegrees: angle('fillLightAzimuthDegrees', 180),
    fillLightElevationDegrees: angle('fillLightElevationDegrees', 89),
    fillLightColor: color('fillLightColor'),
    rimLightAzimuthDegrees: angle('rimLightAzimuthDegrees', 180),
    rimLightElevationDegrees: angle('rimLightElevationDegrees', 89),
    rimLightColor: color('rimLightColor'),
  };
}

export function applyCharacterLightPlacement(
  name: CharacterLight,
  light: DirectionalLight,
  placement: CharacterLightPlacement,
) {
  const azimuthRadians = MathUtils.degToRad(placement[`${name}LightAzimuthDegrees`]);
  const elevationRadians = MathUtils.degToRad(placement[`${name}LightElevationDegrees`]);
  const distance = Math.hypot(...positions[name]);
  const horizontalDistance = distance * Math.cos(elevationRadians);
  light.position.set(
    horizontalDistance * Math.sin(azimuthRadians),
    distance * Math.sin(elevationRadians),
    horizontalDistance * Math.cos(azimuthRadians),
  );
  light.color.set(placement[`${name}LightColor`]);
}

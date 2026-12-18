/**
 * Shared data model for imported runs and saved routes. Owned by the app
 * core: screens read these types but should not change them.
 */
import type { Coord, LngLat } from '../types';

/** One recorded point of an activity. */
export interface TrackPoint {
  lat: number;
  lon: number;
  /** Elevation in metres. */
  ele?: number;
  /** Timestamp in milliseconds since the epoch. */
  time?: number;
  /** Heart rate in beats per minute. */
  hr?: number;
  /**
   * Running cadence in steps per minute (both feet). GPX files from Strava
   * and Garmin store strides per minute (one foot); the parser doubles it.
   */
  cad?: number;
  /** Temperature in °C. */
  temp?: number;
  /** Power in watts. */
  power?: number;
}

export type ActivityType = 'run' | 'trail-run' | 'walk' | 'other';

export interface ActivitySummary {
  /** Metres. */
  distance: number;
  /** Seconds from the first to the last point. */
  elapsedTime: number;
  /** Seconds spent moving (stops removed). Equals elapsedTime when there are no timestamps. */
  movingTime: number;
  /** Seconds per km over moving time; undefined without timestamps. */
  avgPace?: number;
  /** Fastest 1 km rolling pace in seconds per km. */
  bestPace?: number;
  elevationGain: number;
  elevationLoss: number;
  minEle?: number;
  maxEle?: number;
  avgHr?: number;
  maxHr?: number;
  /** Steps per minute. */
  avgCadence?: number;
  maxCadence?: number;
  avgTemp?: number;
  avgPower?: number;
  maxPower?: number;
  /** Which optional streams the file contains. */
  has: { time: boolean; ele: boolean; hr: boolean; cad: boolean; temp: boolean; power: boolean };
  /** [[west, south], [east, north]]. */
  bounds: [[number, number], [number, number]];
}

/** An imported run, without its points (those live in the `tracks` store). */
export interface Activity {
  id: string;
  name: string;
  type: ActivityType;
  /** Start time in ms since the epoch (first timestamp, or import time if the file has none). */
  startTime: number;
  /** Whether startTime came from the file. */
  hasStartTime: boolean;
  fileName: string;
  importedAt: number;
  summary: ActivitySummary;
  notes?: string;
  /** Effort from 1 (very easy) to 10 (maximal), entered by the user. */
  rpe?: number;
  /** Shoe worn (id in the `shoes` store). */
  shoeId?: string;
  /** Where the activity came from. Missing means a GPX import. */
  source?: 'gpx' | 'strava' | 'intervals';
  /** Strava activity id, for activities synced from Strava (used to skip duplicates). */
  stravaId?: number;
  /** Intervals.icu activity id, for activities synced from Intervals.icu (used to skip duplicates). */
  intervalsId?: string;
}

/** A pair of running shoes (store `shoes`). */
export interface Shoe {
  id: string;
  name: string;
  brand?: string;
  model?: string;
  /** Distance in metres already on the shoe before it was added to the app. */
  startDistance: number;
  /** Distance in metres at which the shoe should be retired. */
  retireDistance: number;
  /** Assigned automatically to newly imported runs. At most one shoe has it. */
  isDefault?: boolean;
  /**
   * Local day "YYYY-MM-DD" the shoe went into use; missing means the day of
   * `createdAt`. Only runs from this day on get it as the default shoe.
   */
  inUseSince?: string;
  /** Epoch ms when the shoe was retired; missing while it is in use. */
  retiredAt?: number;
  notes?: string;
  createdAt: number;
}

/** Athlete profile used for heart-rate zones and estimates. */
export interface AthleteSettings {
  maxHr: number;
  restingHr: number;
  /**
   * Upper bound of zones 1–4 as a fraction of max HR; zone 5 is everything
   * above the last bound.
   */
  hrZoneBounds: [number, number, number, number];
  /**
   * Heart rate (bpm) where zones 2–5 start, ascending. Set when the zones were
   * edited or calculated; wins over `hrZoneBounds`.
   */
  hrZoneStarts?: [number, number, number, number];
  /**
   * Pace (s/km) where zones 2–5 start, descending (each zone is faster than
   * the previous one). Without it there are no pace zones.
   */
  paceZoneStarts?: [number, number, number, number];
  /** Lactate threshold heart rate (bpm), the reference for calculated HR zones. */
  lthr?: number;
  /** Threshold pace (s/km), the reference for calculated pace zones. */
  thresholdPace?: number;
  /** Kilograms, optional. */
  weight?: number;
}

export const DEFAULT_SETTINGS: AthleteSettings = {
  maxHr: 190,
  restingHr: 60,
  hrZoneBounds: [0.6, 0.7, 0.8, 0.9],
};

// ---- Saved routes (store `routes`) ----

/**
 * - `routed`: asked from the routing server; ends up as the path, or as a
 *   straight line when the path is almost the same
 * - `straight`: a straight line forced by the user (right-click on the line)
 * - `imported`: geometry from an opened GPX file, kept exactly as it was
 */
export type SegmentKind = 'routed' | 'straight' | 'imported';

/**
 * - `ready`: coords are final
 * - `pending`: waiting for the routing server; coords are a straight placeholder
 * - `failed`: routing failed; coords are a straight-line fallback
 */
export type SegmentStatus = 'ready' | 'pending' | 'failed';

/** The path between two consecutive waypoints of a route. */
export interface Segment {
  from: LngLat;
  to: LngLat;
  kind: SegmentKind;
  status: SegmentStatus;
  coords: Coord[];
}

/**
 * A route from the route editor, kept in the `routes` store. It holds the
 * editor's state exactly (waypoints and the routed geometry), so opening it
 * never asks the routing server again.
 */
export interface SavedRoute {
  id: string;
  /** As typed by the user; empty shows the default name ("Running route"). */
  name: string;
  /** `segments[i]` connects `waypoints[i]` and `waypoints[i + 1]`. */
  waypoints: LngLat[];
  segments: Segment[];
  /** Metres, cached from the segments. */
  distance: number;
  /** Metres climbed (2 m noise threshold, like the editor's stats); 0 without elevation. */
  elevationGain: number;
  /** Epoch ms. */
  createdAt: number;
  /** Epoch ms of the last change. */
  updatedAt: number;
}

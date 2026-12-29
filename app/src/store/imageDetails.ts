// What an image file says about itself: the EXIF, IPTC and XMP a camera,
// scanner or photo program saved inside it. Read in the browser from the
// original file, since gramps-web-api has no request for it and its
// thumbnails don't keep it. Shown by ImageDetailsSection.tsx.
import type { ExpandedTags } from "exifreader";
import { makeDate, type GrampsDate } from "@gramps-connect/gramps-date";
import { getToken } from "../auth/auth";
import { API_BASE } from "../config";
import { parseErrorMessage } from "./api";
import { apiFetch } from "./apiFetch";

/** A JPEG keeps all of this at its start, so a large photo isn't downloaded
 * whole. Other formats may keep it anywhere (WebP at the very end). */
const JPEG_START = 512 * 1024;
/** Longer values in `all` are cut: some programs save whole edit histories. */
const MAX_VALUE = 300;

export interface ImageMoment {
  date: GrampsDate;
  /** "16:49", as the camera's clock had it; null when only a day is given. */
  time: string | null;
}

export interface ImageDetails {
  width: number | null;
  height: number | null;
  /** In bytes; null when the server didn't say. */
  fileSize: number | null;
  format: string | null;
  /** When the picture was made. For a scan, usually the day it was scanned. */
  taken: ImageMoment | null;
  title: string | null;
  descriptions: string[];
  /** Names given to faces, or listed, by a photo program. */
  people: string[];
  keywords: string[];
  /** The place in words. */
  place: string | null;
  position: { lat: number; long: number } | null;
  camera: string | null;
  /** "1/125 s", "f/4.0", "ISO 400", "28 mm" */
  exposure: string[];
  software: string | null;
  creator: string | null;
  copyright: string | null;
  /** Everything readable in the file, under the names the file uses. */
  all: { name: string; value: string }[];
}

interface Tag {
  value?: unknown;
  description?: unknown;
}
type Group = Record<string, Tag | Tag[] | undefined>;

// eslint-disable-next-line no-control-regex
const clean = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).replace(/[\u0000-\u001f]+/g, " ").trim() : "");

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

/** A tag's text values: IPTC repeats a tag for a list, XMP nests one. */
function texts(tag: Tag | Tag[] | undefined): string[] {
  if (!tag) return [];
  if (Array.isArray(tag)) return tag.flatMap(texts);
  if (Array.isArray(tag.value) && tag.value.some((v) => v && typeof v === "object" && "description" in v)) {
    return (tag.value as Tag[]).flatMap(texts);
  }
  const text = clean(tag.description);
  return text ? [text] : [];
}

const first = (...tags: (Tag | Tag[] | undefined)[]): string | null => tags.flatMap(texts)[0] ?? null;

/** A field of an XMP structure, whose own `value` holds the fields. */
function field(tag: unknown, name: string): Tag | undefined {
  const holder = (tag as Tag | undefined)?.value ?? tag;
  return holder && typeof holder === "object" ? (holder as Record<string, Tag>)[name] : undefined;
}

const items = (tag: Tag | undefined): unknown[] => (Array.isArray(tag?.value) ? tag.value : []);

/** The names on face boxes: the standard way (Lightroom, digiKam, Picasa),
 * and Windows Photo Gallery's. */
function regionNames(xmp: Group): string[] {
  const standard = items(field(xmp.Regions, "RegionList")).flatMap((r) => texts(field(r, "Name")));
  const microsoft = items(field(xmp.RegionInfo, "Regions")).flatMap((r) => texts(field(r, "PersonDisplayName")));
  return [...standard, ...microsoft];
}

/** Reads "2010:11:13 16:49:16" (EXIF), "2010-11-13T16:49" (XMP) and dates
 * with only a year or month. Null for a clock never set ("0000:00:00"). */
export function readMoment(text: string | null): ImageMoment | null {
  const match = /^(\d{4})(?:[:-](\d{2})(?:[:-](\d{2})(?:[T ](\d{2}):(\d{2}))?)?)?/.exec(text ?? "");
  if (!match) return null;
  const [year, month, day] = [1, 2, 3].map((i) => Number(match[i] ?? 0));
  if (!year || month > 12 || day > 31 || (day && !month)) return null;
  return { date: makeDate({ start: [day, month, year] }), time: match[4] ? `${match[4]}:${match[5]}` : null };
}

/** "NIKON CORPORATION" + "NIKON D90" says the maker twice. */
function cameraName(make: string | null, model: string | null): string | null {
  if (!make || !model) return model ?? make;
  const maker = make.split(" ")[0].toLowerCase();
  return model.toLowerCase().startsWith(maker) ? model : `${make} ${model}`;
}

function everything(tags: ExpandedTags): { name: string; value: string }[] {
  const groups: [string, unknown][] = [["EXIF", tags.exif], ["IPTC", tags.iptc], ["XMP", tags.xmp]];
  return groups.flatMap(([group, found]) =>
    Object.entries((found ?? {}) as Group).flatMap(([name, tag]) => {
      // The XMP's own source, pointers inside the file, and makers' private data.
      if (name === "_raw" || /Pointer$|^MakerNote$|^PrintIM$/.test(name)) return [];
      const value = unique(texts(tag)).join("; ");
      return value ? [{ name: `${group} ${name}`, value: value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE)}…` : value }] : [];
    }),
  );
}

/** Picks what to show out of the tags ExifReader found. */
export function summarizeTags(tags: ExpandedTags, fileSize: number | null): ImageDetails {
  const file = (tags.file ?? {}) as Group;
  const png = ((tags as { pngFile?: unknown }).pngFile ?? {}) as Group;
  const exif = (tags.exif ?? {}) as Group;
  const iptc = (tags.iptc ?? {}) as Group;
  const xmp = (tags.xmp ?? {}) as Group;

  const number = (...found: (Tag | Tag[] | undefined)[]) => {
    const n = parseInt(first(...found) ?? "", 10);
    return n > 0 ? n : null;
  };
  let width = number(file["Image Width"], png["Image Width"], exif.PixelXDimension, exif.ImageWidth);
  let height = number(file["Image Height"], png["Image Height"], exif.PixelYDimension, exif.ImageLength);
  // 5 to 8: stored on its side, and turned when shown.
  if (Number((exif.Orientation as Tag | undefined)?.value) >= 5) [width, height] = [height, width];

  const title = first(xmp.title, iptc["Object Name"]);
  const seconds = first(exif.ExposureTime);
  const iso = first(exif.ISOSpeedRatings, exif.PhotographicSensitivity);
  const { Latitude: lat, Longitude: long } = tags.gps ?? {};
  const placed = Number.isFinite(lat) && Number.isFinite(long) && !(lat === 0 && long === 0);

  return {
    width,
    height,
    fileSize,
    format: first(file.FileType),
    taken:
      [exif.DateTimeOriginal, xmp.DateTimeOriginal, xmp.DateCreated, iptc["Date Created"], exif.DateTimeDigitized]
        .map((tag) => readMoment(first(tag)))
        .find(Boolean) ?? null,
    title,
    descriptions: unique([exif.ImageDescription, xmp.description, iptc["Caption/Abstract"], exif.UserComment].flatMap(texts)).filter((d) => d !== title),
    people: unique([...regionNames(xmp), ...texts(xmp.PersonInImage)]),
    // Some programs save them all as one, "lake; summer".
    keywords: unique([...texts(xmp.subject), ...texts(iptc.Keywords)].flatMap((k) => k.split(";").map((word) => word.trim()))),
    place:
      unique([
        first(iptc["Sub-location"], xmp.Location) ?? "",
        first(iptc.City, xmp.City) ?? "",
        first(iptc["Province/State"], xmp.State) ?? "",
        first(iptc["Country/Primary Location Name"], xmp.Country) ?? "",
      ]).join(", ") || null,
    position: placed ? { lat: lat!, long: long! } : null,
    camera: cameraName(first(exif.Make), first(exif.Model)),
    exposure: [seconds && `${seconds} s`, first(exif.FNumber), iso && `ISO ${iso}`, first(exif.FocalLength)].filter(Boolean) as string[],
    software: first(exif.Software, xmp.CreatorTool),
    creator: first(exif.Artist, xmp.creator, iptc["By-line"]),
    copyright: first(exif.Copyright, xmp.rights, iptc["Copyright Notice"]),
    all: everything(tags),
  };
}

/** Reads an image file's own details. A file in a format the reader doesn't
 * know still resolves, with only its size. */
export async function readImageDetails(bytes: ArrayBuffer, fileSize: number | null): Promise<ImageDetails> {
  // Only for those who open the section.
  const { default: ExifReader } = await import("exifreader");
  let tags: ExpandedTags = {};
  try {
    tags = ExifReader.load(bytes, { expanded: true });
  } catch (err) {
    console.warn("[image] couldn't read the file's own details", err);
  }
  return summarizeTags(tags, fileSize);
}

export async function fetchImageDetails(handle: string, mime: string, signal?: AbortSignal): Promise<ImageDetails> {
  const headers: Record<string, string> = { Authorization: `Bearer ${await getToken()}` };
  if (mime === "image/jpeg") headers.Range = `bytes=0-${JPEG_START - 1}`;
  const res = await apiFetch(`${API_BASE}/api/media/${encodeURIComponent(handle)}/file`, { headers, signal });
  if (!res.ok) throw new Error(await parseErrorMessage(res));
  const bytes = await res.arrayBuffer();
  // 206: maybe only a part. Then the header has the whole size, but an API at
  // another address may not let the browser read it.
  const partial = res.status === 206 && bytes.byteLength >= JPEG_START;
  const total = partial ? Number(/\/(\d+)$/.exec(res.headers.get("Content-Range") ?? "")?.[1]) || null : bytes.byteLength;
  return readImageDetails(bytes, total);
}

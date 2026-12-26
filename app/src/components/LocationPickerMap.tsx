// The map in LocationPickerDialog.tsx: click to put the pin down, drag it
// to adjust. Loaded lazily (maplibre-gl is the app's heaviest module).
import { useEffect, useRef } from "react";
import { useComputedColorScheme } from "@mantine/core";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { PickerView } from "../store/pickLocation";
import { mapStyleUrl } from "./visuals/mapStyles";

export default function LocationPickerMap({ view, pin, onPick }: {
  /** Where the map opens; read once. */
  view: PickerView;
  pin: [lat: number, long: number] | null;
  onPick: (lat: number, lng: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const dark = useComputedColorScheme("light") === "dark";
  const styleRef = useRef(mapStyleUrl(dark, null));

  useEffect(() => {
    if (!ref.current) return;
    const map = new maplibregl.Map({
      container: ref.current,
      style: styleRef.current,
      center: [view.center[1], view.center[0]],
      zoom: view.zoom,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
    map.getCanvas().style.cursor = "crosshair";
    map.on("click", (e) => onPickRef.current(e.lngLat.lat, e.lngLat.lng));
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // Created once; restyled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lat = pin?.[0];
  const long = pin?.[1];
  useEffect(() => {
    const map = mapRef.current;
    if (!map || lat === undefined || long === undefined) return;
    if (!markerRef.current) {
      const marker = new maplibregl.Marker({ color: "#c0392b", draggable: true }).setLngLat([long, lat]).addTo(map);
      marker.on("dragend", () => {
        const at = marker.getLngLat();
        onPickRef.current(at.lat, at.lng);
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLngLat([long, lat]);
    }
  }, [lat, long]);

  useEffect(() => {
    const style = mapStyleUrl(dark, null);
    if (style === styleRef.current) return;
    styleRef.current = style;
    mapRef.current?.setStyle(style);
  }, [dark]);

  return <div ref={ref} style={{ height: "100%", borderRadius: 4, overflow: "hidden" }} />;
}

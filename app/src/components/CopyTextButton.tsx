import { useEffect, useRef, useState, type ReactNode } from "react";
import { copyText } from "../clipboard";

/** A drop-in for Mantine's CopyButton (same render-prop shape) that also
 * copies on pages served over plain http, where Mantine's version silently
 * does nothing. See clipboard.ts. */
export function CopyTextButton({
  value,
  timeout = 1000,
  children,
}: {
  value: string;
  timeout?: number;
  children: (state: { copied: boolean; copy: () => void }) => ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = () => {
    copyText(value).then(
      () => {
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), timeout);
      },
      () => setCopied(false),
    );
  };
  return <>{children({ copied, copy })}</>;
}

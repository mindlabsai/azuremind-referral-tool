"use client";

import { useLayoutEffect, useRef } from "react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type ExpandingTextareaProps = React.ComponentProps<typeof Textarea> & {
  /** Keep the latest line in view. Only the section currently generating should set this. */
  follow?: boolean;
};

function resizeTextarea(el: HTMLTextAreaElement, follow: boolean) {
  if (el.getClientRects().length === 0) return;
  const previous = el.style.height;
  el.style.height = "0px";
  const measured = el.scrollHeight;
  if (measured < 1) {
    el.style.height = previous;
    return;
  }
  const next = `${measured}px`;
  el.style.height = previous === next ? previous : next;
  if (!follow) return;
  const bottom = el.getBoundingClientRect().bottom;
  const limit = window.innerHeight - 24;
  if (bottom > limit + 8) {
    window.scrollTo({ top: window.scrollY + (bottom - limit), behavior: "auto" });
  }
}

/** Grows with the text so a streaming section stays visible line by line. */
export function ExpandingTextarea({ value, className, follow = false, ...props }: ExpandingTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const run = () => resizeTextarea(el, follow);
    run();
    const observer = new ResizeObserver(() => run());
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, follow]);

  return (
    <Textarea
      {...props}
      ref={ref}
      value={value}
      rows={2}
      className={cn("resize-none overflow-hidden [field-sizing:fixed]", className)}
    />
  );
}

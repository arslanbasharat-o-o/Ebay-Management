"use client";

import * as React from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { Menu } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { MOTION_TOKENS } from "@/lib/ui/motion";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

// Pages can remount the shell. Keep the last selected link so the new rail
// can measure where its highlight should start in its own layout.
let previousDesktopHref: string | null = null;

interface SidebarContextValue {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  animate: boolean;
}

const SidebarContext = React.createContext<SidebarContextValue | null>(null);

export function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error("Sidebar components must be rendered inside <Sidebar />.");
  }
  return context;
}

export function SidebarProvider({
  children,
  open: openProp,
  setOpen: setOpenProp,
  animate = true,
}: {
  children: React.ReactNode;
  open?: boolean;
  setOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  animate?: boolean;
}) {
  const [openState, setOpenState] = React.useState(false);
  const open = openProp ?? openState;
  const setOpen = setOpenProp ?? setOpenState;

  return (
    <SidebarContext.Provider value={{ open, setOpen, animate }}>
      {children}
    </SidebarContext.Provider>
  );
}

export function Sidebar({
  children,
  open,
  setOpen,
  animate,
}: {
  children: React.ReactNode;
  open?: boolean;
  setOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  animate?: boolean;
}) {
  return (
    <SidebarProvider open={open} setOpen={setOpen} animate={animate}>
      {children}
    </SidebarProvider>
  );
}

export function DesktopSidebar({
  className,
  children,
  onMouseEnter,
  onMouseLeave,
  ...props
}: Omit<React.ComponentPropsWithoutRef<typeof motion.aside>, "children"> & {
  children?: React.ReactNode;
}) {
  const { open, setOpen, animate } = useSidebar();
  const reduceMotion = useReducedMotion();
  const railRef = React.useRef<HTMLElement>(null);
  const highlightRef = React.useRef<HTMLSpanElement>(null);
  const slideRef = React.useRef<Animation | null>(null);

  React.useLayoutEffect(() => {
    const rail = railRef.current;
    const highlight = highlightRef.current;
    if (!rail || !highlight || !rail.clientWidth) return;

    const active = rail.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
    if (!active) {
      slideRef.current?.cancel();
      highlight.hidden = true;
      delete rail.dataset.activeHighlight;
      return;
    }

    const railTop = rail.getBoundingClientRect().top;
    const getTop = (element: Element) =>
      element.getBoundingClientRect().top - railTop + rail.scrollTop;
    const previous = Array.from(rail.querySelectorAll("a")).find(
      (link) => link.getAttribute("href") === previousDesktopHref
    );
    const changingLink = previous !== active && !!previous;
    const from = !highlight.hidden && slideRef.current?.playState === "running"
      ? getTop(highlight)
      : previous ? getTop(previous) : getTop(active);
    const to = getTop(active);
    const targetTransform = `translateY(${to}px)`;
    if (previous === active && !highlight.hidden && highlight.style.transform === targetTransform) return;

    slideRef.current?.cancel();
    highlight.style.transform = targetTransform;
    highlight.hidden = false;
    rail.dataset.activeHighlight = "true";
    previousDesktopHref = active.getAttribute("href");

    if (changingLink && from !== to && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      slideRef.current = highlight.animate?.(
        [{ transform: `translateY(${from}px)` }, { transform: targetTransform }],
        {
          duration: MOTION_TOKENS.duration.deliberate * 1000,
          easing: `cubic-bezier(${MOTION_TOKENS.ease.join(", ")})`,
        }
      ) ?? null;
    }
  }, [children, open]);

  return (
    <motion.aside
      ref={railRef}
      data-sidebar-open={open}
      initial={false}
      animate={{ width: animate ? (open ? 256 : 64) : 256 }}
      transition={{
        duration: reduceMotion ? 0 : MOTION_TOKENS.duration.standard,
        ease: MOTION_TOKENS.ease,
      }}
      onMouseEnter={(event) => {
        if (animate) setOpen(true);
        onMouseEnter?.(event);
      }}
      onMouseLeave={(event) => {
        if (animate) setOpen(false);
        onMouseLeave?.(event);
      }}
      aria-label="Primary navigation"
      className={cn(
        "sticky top-14 hidden h-[calc(100dvh-3.5rem)] min-h-0 shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r border-border/70 bg-card px-2 py-3 md:flex",
        className
      )}
      {...props}
    >
      <span ref={highlightRef} className="sidebar-active-highlight" aria-hidden="true" hidden />
      {children}
    </motion.aside>
  );
}

export function MobileSidebar({
  children,
  className,
  currentPage,
  ...props
}: React.ComponentProps<"div"> & { currentPage?: string }) {
  const { setOpen } = useSidebar();
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const handleOpenChange = (nextOpen: boolean) => {
    setMobileOpen(nextOpen);
    setOpen(nextOpen);
  };

  return (
    <div
      className={cn(
        "sticky top-14 z-30 flex h-12 shrink-0 items-center gap-3 border-b border-border/70 bg-background/95 px-3 backdrop-blur-sm md:hidden",
        className
      )}
      {...props}
    >
      <Dialog open={mobileOpen} onOpenChange={handleOpenChange}>
        <DialogTrigger asChild>
          <Button
            type="button"
            aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
            aria-expanded={mobileOpen}
            variant="icon"
            size="icon"
            className="shrink-0 text-muted-foreground"
          >
            <Menu aria-hidden="true" className="size-4" />
          </Button>
        </DialogTrigger>
        <DialogContent className="drawer-content !left-0 !top-0 !h-dvh !w-screen !max-w-none !translate-x-0 !translate-y-0 flex flex-col gap-5 overflow-y-auto rounded-none border-0 p-5 sm:p-8">
          <DialogTitle className="sr-only">Navigation</DialogTitle>
          <div
            className="flex min-h-0 flex-1 flex-col"
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("a")) handleOpenChange(false);
            }}
          >
            {children}
          </div>
        </DialogContent>
      </Dialog>
      {currentPage && (
        <span className="min-w-0 truncate text-sm font-medium text-foreground">
          {currentPage}
        </span>
      )}
    </div>
  );
}

export function SidebarBody({
  children,
  className,
  mobileClassName,
  currentPage,
}: {
  children: React.ReactNode;
  className?: string;
  mobileClassName?: string;
  currentPage?: string;
}) {
  return (
    <>
      <DesktopSidebar className={className}>{children}</DesktopSidebar>
      <MobileSidebar className={mobileClassName} currentPage={currentPage}>
        {children}
      </MobileSidebar>
    </>
  );
}

export type SidebarLinkItem = {
  label: string;
  href: React.ComponentProps<typeof Link>["href"];
  icon: React.ReactNode;
};

type SidebarLinkProps = Omit<
  React.ComponentProps<typeof Link>,
  "href" | "children"
> & {
  link: SidebarLinkItem;
  active?: boolean;
};

export function SidebarLink({
  link,
  active = false,
  className,
  ...props
}: SidebarLinkProps) {
  const { open, animate } = useSidebar();
  const reduceMotion = useReducedMotion();

  return (
    <Link
      href={link.href}
      aria-label={!open ? link.label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/sidebar relative flex items-center overflow-hidden rounded-md border-l-2 text-sm font-normal transition-colors duration-[var(--motion-fast)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        open
          ? "h-9 w-full justify-start gap-2.5 px-2.5"
          : "mx-auto h-9 w-9 justify-center border-transparent px-0",
        active
          ? open
            ? "border-primary bg-accent font-medium text-accent-foreground"
            : "bg-accent font-medium text-accent-foreground ring-1 ring-primary/30"
          : "border-transparent text-secondary-foreground hover:bg-muted",
        className
      )}
      {...props}
    >
      <span aria-hidden="true" className="flex shrink-0 items-center justify-center">
        {link.icon}
      </span>
      <motion.span
        initial={false}
        animate={{
          width: animate && !open ? 0 : "auto",
          opacity: animate && !open ? 0 : 1,
        }}
        transition={{ duration: reduceMotion ? 0 : MOTION_TOKENS.duration.fast, ease: MOTION_TOKENS.ease }}
        aria-hidden={!open}
        className="min-w-0 overflow-hidden whitespace-nowrap text-sm"
      >
        {link.label}
      </motion.span>
    </Link>
  );
}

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

  return (
    <motion.aside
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
      {children}
    </motion.aside>
  );
}

export function MobileSidebar({
  children,
  className,
  ...props
}: React.ComponentProps<"div">) {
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
    </div>
  );
}

export function SidebarBody({
  children,
  className,
  mobileClassName,
}: {
  children: React.ReactNode;
  className?: string;
  mobileClassName?: string;
}) {
  return (
    <>
      <DesktopSidebar className={className}>{children}</DesktopSidebar>
      <MobileSidebar className={mobileClassName}>
        {children}
      </MobileSidebar>
    </>
  );
}

export type SidebarLinkItem = {
  label: string;
  href: React.ComponentProps<typeof Link>["href"];
  icon: React.ReactNode;
  badgeCount?: number;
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
  const hasAlert = (link.badgeCount ?? 0) > 0;

  return (
    <Link
      href={link.href}
      aria-label={!open ? (hasAlert ? `${link.label} (${link.badgeCount} pending)` : link.label) : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/sidebar relative flex items-center overflow-hidden rounded-lg text-base font-medium transition-all duration-[var(--motion-fast)]",
        "focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20",
        open
          ? "h-11 min-h-[44px] w-full justify-start gap-3 px-3"
          : "mx-auto h-11 w-11 min-h-[44px] min-w-[44px] justify-center px-0",
        active
          ? "bg-accent text-accent-foreground font-semibold shadow-2xs border border-primary/20"
          : "text-secondary-foreground hover:bg-muted hover:text-foreground border border-transparent",
        className
      )}
      {...props}
    >
      <span aria-hidden="true" className="relative flex shrink-0 items-center justify-center self-center [&>svg]:self-center">
        {link.icon}
        {!open && hasAlert && (
          <span
            className="absolute -right-1 -top-1 size-2 rounded-full bg-destructive ring-2 ring-card"
          />
        )}
      </span>
      <motion.span
        initial={false}
        animate={{
          width: animate && !open ? 0 : "auto",
          opacity: animate && !open ? 0 : 1,
        }}
        transition={{ duration: reduceMotion ? 0 : MOTION_TOKENS.duration.fast, ease: MOTION_TOKENS.ease }}
        aria-hidden={!open}
        className={cn(
          "min-w-0 overflow-hidden whitespace-nowrap text-base",
          open ? "flex-1" : "flex-none"
        )}
      >
        {link.label}
      </motion.span>
      {open && hasAlert && (
        <span
          aria-hidden="true"
          className="ml-auto inline-flex items-center gap-1.5 shrink-0"
        >
          <span className="size-2 rounded-full bg-destructive" />
        </span>
      )}
    </Link>
  );
}

"use client";

import * as React from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { Menu } from "lucide-react";
import { cn } from "@/lib/utils";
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
}: React.ComponentProps<typeof motion.aside>) {
  const { open, setOpen, animate } = useSidebar();

  return (
    <motion.aside
      initial={false}
      animate={{ width: animate ? (open ? 256 : 64) : 256 }}
      transition={{ duration: MOTION_TOKENS.duration.standard, ease: MOTION_TOKENS.ease }}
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
        "sticky top-14 hidden h-[calc(100dvh-3.5rem)] min-h-0 shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r border-border/70 bg-background px-2 py-3 md:flex",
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
          <button
            type="button"
            aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
            aria-expanded={mobileOpen}
            className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Menu aria-hidden="true" className="size-4" />
          </button>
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

  return (
    <Link
      href={link.href}
      aria-label={!open ? link.label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/sidebar flex items-center overflow-hidden rounded-md border-l-2 text-sm font-normal transition-colors duration-[var(--motion-fast)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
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
        transition={{ duration: 0.14, ease: "easeOut" }}
        aria-hidden={!open}
        className="min-w-0 overflow-hidden whitespace-nowrap text-sm"
      >
        {link.label}
      </motion.span>
    </Link>
  );
}

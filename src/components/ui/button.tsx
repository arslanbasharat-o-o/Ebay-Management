"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Check, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "type-ui-control relative inline-flex min-w-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-[var(--motion-fast)] ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.98] motion-reduce:active:scale-100 disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed data-[pending=true]:cursor-wait [&>svg]:shrink-0 [&>svg]:self-center",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[0_2px_8px_-2px_rgba(15,23,42,0.12)] hover:bg-button-primary-hover active:shadow-none",
        primary:
          "bg-primary text-primary-foreground shadow-[0_2px_8px_-2px_rgba(15,23,42,0.12)] hover:bg-button-primary-hover active:shadow-none",
        destructive:
          "bg-destructive text-destructive-foreground shadow-[0_2px_8px_-2px_rgba(225,29,72,0.15)] hover:bg-button-destructive-hover active:shadow-none",
        outline:
          "border-border/70 bg-card text-card-foreground hover:bg-accent/60 hover:text-accent-foreground hover:border-foreground/25",
        secondary:
          "border-border/60 bg-secondary text-secondary-foreground hover:bg-accent/70 hover:text-accent-foreground",
        ghost:
          "text-foreground hover:bg-accent/50 hover:text-accent-foreground",
        icon:
          "text-foreground hover:bg-accent/50 hover:text-accent-foreground",
        link:
          "text-primary underline-offset-4 hover:underline p-0 min-h-0 h-auto",
        success:
          "bg-success text-success-foreground shadow-[0_2px_8px_-2px_rgba(22,101,52,0.15)] hover:bg-button-success-hover active:shadow-none",
      },
      size: {
        default: "h-9 px-3.5 py-1.5 text-xs sm:text-sm [&>svg]:size-4",
        sm: "h-8 px-2.5 py-1 text-xs [&>svg]:size-3.5",
        lg: "h-10 px-5 py-2 text-sm sm:text-base [&>svg]:size-5",
        icon: "size-9 p-0 [&>svg]:size-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

type ButtonClickHandler = React.MouseEventHandler<HTMLButtonElement>;

export interface ButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick">,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Reflect a request or operation state controlled by its owner. */
  isPending?: boolean;
  /** Text shown while pending; the original content keeps the button's width. */
  loadingText?: string;
  /** Brief success confirmation, cleared automatically after successDuration. */
  isSuccess?: boolean;
  successText?: string;
  successDuration?: number;
  startIcon?: React.ReactNode;
  endIcon?: React.ReactNode;
  fullWidth?: boolean;
  tooltip?: string;
  /** Owns error reporting when provided. Otherwise the button shows a toast. */
  onError?: (error: unknown) => void;
  onClick?: ButtonClickHandler;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    "then" in value &&
    typeof value.then === "function"
  );
}

function getNodeLabel(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getNodeLabel).filter(Boolean).join(" ");
  if (!React.isValidElement<{ children?: React.ReactNode; "aria-label"?: string; "aria-hidden"?: boolean }>(node)) return "";
  if (node.props["aria-hidden"] === true) return "";
  return node.props["aria-label"] ?? getNodeLabel(node.props.children);
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : "This action failed. You can try again.";
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      isPending = false,
      loadingText,
      isSuccess = false,
      successText,
      successDuration = 1400,
      startIcon,
      endIcon,
      fullWidth = false,
      tooltip,
      onError,
      onClick,
      children,
      disabled,
      title,
      ...props
    },
    ref
  ) => {
    const [autoPending, setAutoPending] = React.useState(false);
    const [successExpired, setSuccessExpired] = React.useState(false);
    const pendingRef = React.useRef(false);
    const pending = isPending || autoPending;
    const success = isSuccess && !successExpired && !pending;
    const liveMessage = pending
      ? loadingText ?? "Processing"
      : success
        ? successText ?? "Done"
        : null;
    const content = (
      <span
        data-button-content=""
        className={cn("contents", (pending || success) && "invisible")}
      >
        {startIcon && <span data-icon="inline-start" className="inline-flex shrink-0 [&>svg]:size-4">{startIcon}</span>}
        {children}
        {endIcon && <span data-icon="inline-end" className="inline-flex shrink-0 [&>svg]:size-4">{endIcon}</span>}
      </span>
    );

    React.useEffect(() => {
      setSuccessExpired(false);
      if (!isSuccess) return;

      const timeout = window.setTimeout(
        () => setSuccessExpired(true),
        Math.max(0, successDuration)
      );
      return () => window.clearTimeout(timeout);
    }, [isSuccess, successDuration]);

    const reportError = (error: unknown) => {
      if (onError) onError(error);
      else toast.error(getErrorMessage(error));
    };

    const handleClick: ButtonClickHandler = (event) => {
      if (disabled || pending || pendingRef.current) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      let result: unknown;

      try {
        result = onClick?.(event) as unknown;
      } catch (error) {
        reportError(error);
        return;
      }

      if (!isPromiseLike(result)) return;

      pendingRef.current = true;
      setAutoPending(true);
      void Promise.resolve(result)
        .catch(reportError)
        .finally(() => {
          pendingRef.current = false;
          setAutoPending(false);
        });
    };

    const buttonClassName = cn(
      buttonVariants({ variant, size, className }),
      fullWidth && "w-full",
      (disabled || pending) && "pointer-events-none",
      disabled && !pending && "cursor-not-allowed border-border bg-muted text-muted-foreground"
    );

    if (asChild) {
      const Comp = Slot;
      return (
        <Comp
          {...props}
          className={buttonClassName}
          ref={ref}
          aria-disabled={disabled || pending || undefined}
          aria-busy={pending || undefined}
          data-pending={pending ? "true" : undefined}
          title={tooltip ?? title}
          onClick={disabled || pending || onClick ? handleClick : undefined}
          tabIndex={disabled || pending ? -1 : props.tabIndex}
        >
          {children}
        </Comp>
      );
    }

    return (
      <>
      <button
        {...props}
        className={buttonClassName}
        ref={ref}
        disabled={disabled || pending}
        aria-busy={pending || undefined}
        aria-label={
          props["aria-label"] ??
          (!props["aria-labelledby"] ? getNodeLabel(children) || undefined : undefined)
        }
        data-pending={pending ? "true" : undefined}
        data-success={success ? "true" : undefined}
        title={tooltip ?? title}
        onClick={onClick ? handleClick : undefined}
      >
        {content}
        {pending && (
            <span className="button-feedback absolute inset-0 flex min-w-0 items-center justify-center gap-2 overflow-hidden px-3" aria-hidden="true">
              <LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" />
              {loadingText && <span className="truncate">{loadingText}</span>}
            </span>
        )}
        {success && (
            <span className="button-feedback absolute inset-0 flex min-w-0 items-center justify-center gap-2 overflow-hidden px-3" aria-hidden="true">
              <Check className="size-4 shrink-0" />
              <span className="truncate">{successText ?? "Done"}</span>
            </span>
        )}
      </button>
      {liveMessage && (
        <span className="sr-only" role="status" aria-live="polite">
          {liveMessage}
        </span>
      )}
      </>
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };

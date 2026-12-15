"use client";

import * as React from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SearchableSelectOption {
  value: string;
  label: string;
  subLabel?: string;
  description?: string;
  disabled?: boolean;
}

function matchesQuery(option: SearchableSelectOption, query: string) {
  return [option.label, option.subLabel, option.description, option.value]
    .some((text) => text?.toLowerCase().includes(query));
}

export interface SearchableSelectFooterAction {
  label: string;
  onClick: (searchQuery: string) => void;
  icon?: React.ReactNode;
}

export interface SearchableSelectProps {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  footerAction?: SearchableSelectFooterAction;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  triggerClassName?: string;
  popoverClassName?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}

export function SearchableSelect({
  id,
  name,
  value: controlledValue,
  defaultValue = "",
  onChange,
  options,
  placeholder = "Select an option",
  searchPlaceholder = "Search...",
  emptyText = "No results found.",
  footerAction,
  disabled = false,
  required = false,
  className = "",
  triggerClassName = "",
  popoverClassName = "",
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: SearchableSelectProps) {
  const [internalValue, setInternalValue] = React.useState(defaultValue);
  const [isOpen, setIsOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [activeValue, setActiveValue] = React.useState<string>();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const activeOptionRef = React.useRef<HTMLDivElement>(null);
  const [portalContainer, setPortalContainer] = React.useState<HTMLElement | null>(null);
  const listId = React.useId();

  const selectedValue = controlledValue ?? internalValue;
  const selectedOption = options.find((option) => option.value === selectedValue);

  const filteredOptions = React.useMemo(() => {
    if (!searchQuery.trim()) return options;
    const query = searchQuery.toLowerCase().trim();
    return options.filter((option) => matchesQuery(option, query));
  }, [options, searchQuery]);

  const availableOptions = filteredOptions.filter((option) => !option.disabled);
  const activeIndex = availableOptions.findIndex((option) => option.value === activeValue);
  const activeOption = availableOptions[activeIndex];
  const activeOptionId = activeOption && `${listId}-${filteredOptions.indexOf(activeOption)}`;

  function changeOpen(open: boolean) {
    setIsOpen(open);
    setSearchQuery("");
    setActiveValue(undefined);
  }

  function select(option: SearchableSelectOption) {
    if (disabled || option.disabled) return;
    if (controlledValue === undefined) setInternalValue(option.value);
    onChange?.(option.value);
    changeOpen(false);
  }

  function handleSearchKeyDown(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;

    if (event.key === "Tab") {
      // Resume tab order at the trigger, since the popup is portaled.
      triggerRef.current?.focus();
      changeOpen(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const count = availableOptions.length;
      const next = activeIndex === -1 && direction === -1
        ? count - 1
        : (activeIndex + direction + count) % count;
      setActiveValue(availableOptions[next]?.value);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = availableOptions[activeIndex] ?? (availableOptions.length === 1 ? availableOptions[0] : undefined);
      if (option) select(option);
    }
  }

  React.useEffect(() => {
    activeOptionRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeOptionId]);

  React.useEffect(() => {
    if (disabled) setIsOpen(false);
  }, [disabled]);

  React.useEffect(() => {
    const dialogHost = containerRef.current?.closest('[role="dialog"]');
    setPortalContainer(dialogHost instanceof HTMLElement ? dialogHost : null);
  }, []);

  return (
    <div ref={containerRef} className={cn("relative w-full", className)}>
      {/* Hidden select for HTML5 form validation, submission, and test compatibility */}
      <select
        name={name}
        value={selectedValue}
        required={required}
        disabled={disabled}
        onChange={(event) => {
          const option = options.find(({ value }) => value === event.target.value);
          if (option) select(option);
        }}
        tabIndex={-1}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 -z-10"
      >
        {!options.some((option) => option.value === "") && <option value="">{placeholder}</option>}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>

      <Popover.Root open={isOpen && !disabled} onOpenChange={changeOpen}>
        <Popover.Trigger
          ref={triggerRef}
          id={id}
          data-slot="select-trigger"
          data-testid={dataTestId}
          disabled={disabled}
          aria-label={ariaLabel || selectedOption?.label || placeholder}
          onKeyDown={(event) => {
            if (!isOpen && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              changeOpen(true);
            }
          }}
          className={cn(
            "flex h-9 w-full min-w-0 items-center justify-between rounded-lg border border-input bg-card px-3 py-1.5 text-xs sm:text-sm text-left shadow-2xs transition-colors duration-[var(--motion-fast)]",
            "hover:border-foreground/40",
            "focus:outline-none focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20",
            "disabled:cursor-not-allowed disabled:bg-muted/40 disabled:opacity-60",
            "dark:border-input dark:bg-card dark:hover:border-foreground/40",
            !selectedOption && "text-muted-foreground/80",
            triggerClassName
          )}
        >
          <div className="flex items-center min-w-0 flex-1 gap-2 mr-2">
            {selectedOption ? (
              <span className="truncate font-medium text-foreground">
                {selectedOption.label}
              </span>
            ) : (
              <span className="truncate">{placeholder}</span>
            )}
            {selectedOption?.subLabel && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground">
                {selectedOption.subLabel}
              </span>
            )}
          </div>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
              isOpen && "rotate-180"
            )}
          />
        </Popover.Trigger>

        <Popover.Portal container={portalContainer ?? undefined}>
          <Popover.Content
            sideOffset={4}
            collisionPadding={8}
            hideWhenDetached
            aria-label={ariaLabel || placeholder}
            className={cn(
              "z-[60] flex max-h-[var(--radix-popover-content-available-height)] min-w-[var(--radix-popover-trigger-width)] w-auto max-w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border/60 bg-popover p-1 text-popover-foreground shadow-soft-lg dark:border-white/10 dark:shadow-none",
              popoverClassName
            )}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              searchInputRef.current?.focus({ preventScroll: true });
            }}
          >
            {/* Search Header */}
            <div className="flex items-center gap-2 shrink-0 border-b border-border/60 px-3 py-2 bg-muted/20 rounded-t-lg">
              <Search className="h-4 w-4 shrink-0 text-muted-foreground self-center" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  const query = e.target.value.toLowerCase().trim();
                  setActiveValue(options.find((option) => !option.disabled && matchesQuery(option, query))?.value);
                }}
                role="combobox"
                aria-expanded="true"
                aria-autocomplete="list"
                aria-controls={listId}
                aria-activedescendant={activeOptionId}
                onKeyDown={handleSearchKeyDown}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="h-9 min-h-[36px] w-full bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setActiveValue(undefined);
                    searchInputRef.current?.focus({ preventScroll: true });
                  }}
                  className="flex size-7 min-w-[28px] min-h-[28px] items-center justify-center rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Clear search"
                  tabIndex={-1}
                >
                  <X className="h-4 w-4 self-center" />
                </button>
              )}
            </div>

            {/* Options List */}
            <div
              id={listId}
              role="listbox"
              aria-label={ariaLabel || placeholder}
              className="min-h-0 max-h-60 overflow-y-auto overscroll-contain p-1"
            >
              {filteredOptions.length === 0 ? (
                <div className="py-5 px-3 text-center text-sm text-muted-foreground line-prose mx-auto space-y-3">
                  <p>{emptyText}</p>
                  {footerAction && (
                    <button
                      type="button"
                      onPointerDown={(event) => {
                        if (event.pointerType === "mouse") event.preventDefault();
                      }}
                      onClick={() => {
                        const query = searchQuery;
                        changeOpen(false);
                        footerAction.onClick(query);
                      }}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/15"
                    >
                      {footerAction.icon}
                      <span>{footerAction.label}</span>
                    </button>
                  )}
                </div>
              ) : (
                filteredOptions.map((opt, index) => {
                  const isSelected = opt.value === selectedValue;
                  const optionId = `${listId}-${index}`;
                  const isHighlighted = optionId === activeOptionId;

                  return (
                    <div
                      key={opt.value}
                      id={optionId}
                      ref={isHighlighted ? activeOptionRef : undefined}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={opt.disabled}
                      onPointerDown={(event) => {
                        if (event.pointerType === "mouse") event.preventDefault();
                      }}
                      onClick={() => select(opt)}
                      className={cn(
                        "flex min-h-[44px] cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-base transition-colors",
                        !opt.disabled && "hover:bg-accent/60 hover:text-accent-foreground",
                        isHighlighted && "bg-accent/60 text-accent-foreground",
                        isSelected && "bg-accent text-accent-foreground font-semibold",
                        opt.disabled && "cursor-not-allowed opacity-50"
                      )}
                    >
                      <div className="min-w-0 flex-1 pr-2">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-foreground font-medium">
                            {opt.label}
                          </span>
                          {opt.subLabel && (
                            <span className="shrink-0 rounded bg-muted/80 px-1.5 py-0.5 font-mono text-xs font-normal text-muted-foreground">
                              {opt.subLabel}
                            </span>
                          )}
                        </div>
                        {opt.description && (
                          <p className="mt-0.5 truncate text-xs text-muted-foreground line-prose">
                            {opt.description}
                          </p>
                        )}
                      </div>

                      {isSelected && (
                        <Check className="h-4 w-4 shrink-0 text-primary self-center" aria-hidden="true" />
                      )}
                    </div>
                  );
                })
              )}
            </div>
            {footerAction && filteredOptions.length > 0 && (
              <div className="shrink-0 border-t border-border/60 p-1">
                <button
                  type="button"
                  onPointerDown={(event) => {
                    if (event.pointerType === "mouse") event.preventDefault();
                  }}
                  onClick={() => {
                    const query = searchQuery;
                    changeOpen(false);
                    footerAction.onClick(query);
                  }}
                  className="flex min-h-[38px] w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/10"
                >
                  {footerAction.icon}
                  <span>{footerAction.label}</span>
                </button>
              </div>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

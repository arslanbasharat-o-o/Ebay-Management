"use client";

import * as React from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SearchableSelectOption {
  value: string;
  label: string;
  subLabel?: string;
  description?: string;
  disabled?: boolean;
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
  disabled = false,
  required = false,
  className = "",
  triggerClassName = "",
  popoverClassName = "",
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: SearchableSelectProps) {
  const [internalValue, setInternalValue] = React.useState<string>(
    controlledValue !== undefined ? controlledValue : defaultValue
  );
  const [isOpen, setIsOpen] = React.useState(false);
  const [openUpward, setOpenUpward] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [highlightedIndex, setHighlightedIndex] = React.useState<number>(-1);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const optionsListRef = React.useRef<HTMLDivElement>(null);

  const isControlled = controlledValue !== undefined;
  const selectedValue = isControlled ? controlledValue : internalValue;

  const selectedOption = React.useMemo(
    () => options.find((opt) => opt.value === selectedValue),
    [options, selectedValue]
  );

  const filteredOptions = React.useMemo(() => {
    if (!searchQuery.trim()) return options;
    const query = searchQuery.toLowerCase().trim();
    return options.filter((opt) => {
      const labelMatch = opt.label.toLowerCase().includes(query);
      const subMatch = opt.subLabel?.toLowerCase().includes(query);
      const descMatch = opt.description?.toLowerCase().includes(query);
      const valMatch = opt.value.toLowerCase().includes(query);
      return labelMatch || subMatch || descMatch || valMatch;
    });
  }, [options, searchQuery]);

  // Sync external controlled value
  React.useEffect(() => {
    if (isControlled) {
      setInternalValue(controlledValue ?? "");
    }
  }, [isControlled, controlledValue]);

  // Handle open direction & focus search input
  React.useEffect(() => {
    if (isOpen) {
      setSearchQuery("");
      setHighlightedIndex(-1);

      // Check if popover should flip upward
      if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        if (spaceBelow < 280 && spaceAbove > 220) {
          setOpenUpward(true);
        } else {
          setOpenUpward(false);
        }
      }

      const timer = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 35);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [isOpen]);

  // Click outside to close
  React.useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const handleSelect = React.useCallback(
    (val: string) => {
      if (!isControlled) {
        setInternalValue(val);
      }
      onChange?.(val);
      setIsOpen(false);
      triggerRef.current?.focus();
    },
    [isControlled, onChange]
  );

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (disabled) return;

    if (!isOpen) {
      if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
        event.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    switch (event.key) {
      case "Escape":
        event.preventDefault();
        setIsOpen(false);
        triggerRef.current?.focus();
        break;
      case "Tab":
        setIsOpen(false);
        break;
      case "ArrowDown":
        event.preventDefault();
        setHighlightedIndex((prev) =>
          prev < filteredOptions.length - 1 ? prev + 1 : 0
        );
        break;
      case "ArrowUp":
        event.preventDefault();
        setHighlightedIndex((prev) =>
          prev > 0 ? prev - 1 : filteredOptions.length - 1
        );
        break;
      case "Enter":
        event.preventDefault();
        {
          const opt = highlightedIndex >= 0 ? filteredOptions[highlightedIndex] : undefined;
          if (opt && !opt.disabled) {
            handleSelect(opt.value);
          } else if (filteredOptions.length === 1) {
            const only = filteredOptions[0];
            if (only && !only.disabled) {
              handleSelect(only.value);
            }
          }
        }
        break;
    }
  };

  // Scroll active item into view
  React.useEffect(() => {
    if (highlightedIndex >= 0 && optionsListRef.current) {
      const activeEl = optionsListRef.current.children[highlightedIndex] as HTMLElement;
      if (activeEl) {
        activeEl.scrollIntoView({ block: "nearest" });
      }
    }
  }, [highlightedIndex]);

  return (
    <div
      ref={containerRef}
      className={cn("relative w-full", isOpen ? "z-50" : "z-auto", className)}
      onKeyDown={handleKeyDown}
    >
      {/* Hidden select for HTML5 form validation, submission, and test compatibility */}
      <select
        id={id}
        name={name}
        value={selectedValue}
        required={required}
        disabled={disabled}
        onChange={(e) => handleSelect(e.target.value)}
        tabIndex={-1}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 -z-10"
      >
        <option value="">{placeholder}</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>

      {/* Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        id={id ? `${id}-trigger` : undefined}
        data-slot="select-trigger"
        data-testid={dataTestId}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel || selectedOption?.label || placeholder}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        className={cn(
          "flex h-11 min-h-[44px] w-full items-center justify-between rounded-lg border border-input bg-card px-3.5 py-2.5 text-base text-left shadow-2xs transition-colors duration-[var(--motion-fast)]",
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
      </button>

      {/* Custom Popover */}
      {isOpen && (
        <div
          role="listbox"
          tabIndex={-1}
          className={cn(
            "absolute left-0 z-50 w-full min-w-[240px] overflow-hidden rounded-xl border border-border/60 bg-popover text-popover-foreground shadow-soft-lg animate-in fade-in-0 zoom-in-95 duration-100 dark:border-white/10 dark:shadow-none p-1",
            openUpward
              ? "bottom-[calc(100%+4px)] origin-bottom"
              : "top-[calc(100%+4px)] origin-top",
            popoverClassName
          )}
        >
          {/* Search Header */}
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 bg-muted/20 rounded-t-lg">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground self-center" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setHighlightedIndex(0);
              }}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="h-9 min-h-[36px] w-full bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  searchInputRef.current?.focus();
                }}
                className="flex size-7 min-w-[28px] min-h-[28px] items-center justify-center rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Clear search"
              >
                <X className="h-4 w-4 self-center" />
              </button>
            )}
          </div>

          {/* Options List */}
          <div
            ref={optionsListRef}
            className="max-h-60 overflow-y-auto p-1 focus:outline-none"
          >
            {filteredOptions.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground line-prose mx-auto">
                {emptyText}
              </div>
            ) : (
              filteredOptions.map((opt, index) => {
                const isSelected = opt.value === selectedValue;
                const isHighlighted = index === highlightedIndex;

                return (
                  <div
                    key={opt.value}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={opt.disabled}
                    onClick={() => !opt.disabled && handleSelect(opt.value)}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    className={cn(
                      "flex min-h-[44px] cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-base transition-colors",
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
        </div>
      )}
    </div>
  );
}

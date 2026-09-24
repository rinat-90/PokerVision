import {
  useEffect,
  useRef,
  useState,
} from "react";

import "./SessionMenu.css";

interface SessionMenuProps {
  onImport: () => void;
  onExport: () => void;
  onClear: () => void;
}

export function SessionMenu({
                              onImport,
                              onExport,
                              onClear,
                            }: SessionMenuProps) {
  const [
    open,
    setOpen,
  ] = useState(false);

  const menuRef =
    useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (
      event: PointerEvent,
    ) => {
      if (
        menuRef.current !== null &&
        !menuRef.current.contains(
          event.target as Node,
        )
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (
      event: globalThis.KeyboardEvent,
    ) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener(
      "pointerdown",
      handlePointerDown,
    );

    document.addEventListener(
      "keydown",
      handleKeyDown,
    );

    return () => {
      document.removeEventListener(
        "pointerdown",
        handlePointerDown,
      );

      document.removeEventListener(
        "keydown",
        handleKeyDown,
      );
    };
  }, [open]);

  const runAction = (
    action: () => void,
  ) => {
    setOpen(false);
    action();
  };

  return (
    <div
      ref={menuRef}
      className="session-menu"
    >
      <button
        className="session-menu-trigger"
        type="button"
        aria-label="Session actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() =>
          setOpen((current) => !current)
        }
      >
        •••
      </button>

      {open ? (
        <div
          className="session-menu-popover"
          role="menu"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() =>
              runAction(onImport)
            }
          >
            Import session
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() =>
              runAction(onExport)
            }
          >
            Export session
          </button>

          <div
            className="session-menu-divider"
          />

          <button
            className="session-menu-danger"
            type="button"
            role="menuitem"
            onClick={() =>
              runAction(onClear)
            }
          >
            Clear session
          </button>
        </div>
      ) : null}
    </div>
  );
}
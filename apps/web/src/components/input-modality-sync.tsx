import * as React from "react"

type InputModality = "keyboard" | "pointer"

/**
 * Tracks whether focus came from the keyboard or a pointer.
 * Pressing Shift alone must not toggle the keyboard modality: Chromium would
 * otherwise make the already-focused mail row match :focus-visible and paint
 * a blue ring just because the user tapped Shift.
 */
export function InputModalitySync() {
  React.useEffect(() => {
    const root = document.documentElement
    const setModality = (value: InputModality) => {
      if (root.dataset.input !== value) root.dataset.input = value
    }
    const onPointerDown = () => setModality("pointer")
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Tab" ||
        event.key.startsWith("Arrow") ||
        event.key === "Enter" ||
        event.key === " " ||
        event.key === "Escape"
      ) {
        setModality("keyboard")
      }
    }

    if (!root.dataset.input) setModality("keyboard")
    window.addEventListener("pointerdown", onPointerDown, true)
    window.addEventListener("keydown", onKeyDown, true)
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("keydown", onKeyDown, true)
    }
  }, [])

  return null
}

import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-out-quart focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "border border-transparent bg-[hsl(var(--button-ink))] text-[hsl(var(--button-ink-foreground))] shadow-[var(--button-ink-shadow)] hover:bg-[hsl(var(--button-ink-hover))] hover:shadow-[var(--button-ink-shadow-hover)] active:translate-y-0.5 active:scale-[0.98] active:bg-[hsl(var(--button-ink-active))] active:shadow-none active:duration-75",
        destructive:
          "border border-transparent bg-destructive text-destructive-foreground shadow-[var(--control-shadow)] hover:bg-destructive/92 hover:shadow-[var(--control-shadow-hover)]",
        outline:
          "border border-input bg-card text-foreground shadow-[var(--control-shadow)] hover:border-brand/30 hover:bg-accent/70 hover:text-accent-foreground hover:shadow-[var(--control-shadow-hover)]",
        secondary:
          "border border-transparent bg-secondary text-secondary-foreground shadow-[var(--control-shadow)] hover:bg-secondary/75 hover:shadow-[var(--control-shadow-hover)]",
        ghost: "border border-transparent hover:bg-accent/80 hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-lg px-3 text-xs",
        lg: "h-10 rounded-lg px-8",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }

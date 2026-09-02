// Design System — Button. Consolidates the shadcn Button behind a stable,
// intent-based API. Presentation-only (no business logic, no IPC, no fs).
import * as React from "react";
import { Button as ShadcnButton } from "../button";

type Variant = "primary" | "secondary" | "outline" | "ghost" | "danger";
type Size = "sm" | "md" | "lg" | "icon";

type ShadcnVariant = React.ComponentProps<typeof ShadcnButton>["variant"];
type ShadcnSize = React.ComponentProps<typeof ShadcnButton>["size"];

const VARIANT: Record<Variant, ShadcnVariant> = {
  primary: "default",
  secondary: "secondary",
  outline: "outline",
  ghost: "ghost",
  danger: "destructive",
};

const SIZE: Record<Size, ShadcnSize> = {
  sm: "sm",
  md: "default",
  lg: "lg",
  icon: "icon",
};

export interface ButtonProps extends Omit<React.ComponentProps<typeof ShadcnButton>, "variant" | "size"> {
  variant?: Variant;
  size?: Size;
}

export function Button({ variant = "primary", size = "md", className, ...props }: ButtonProps) {
  return <ShadcnButton variant={VARIANT[variant]} size={SIZE[size]} className={className} {...props} />;
}

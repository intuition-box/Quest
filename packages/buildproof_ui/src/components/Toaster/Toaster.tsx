import { Toaster as Sonner, toast } from 'sonner'

type ToasterProps = React.ComponentProps<typeof Sonner>

// The app is dark-only; pass `theme` to override.
const Toaster = ({ theme = 'dark', ...props }: ToasterProps) => {
  return (
    <Sonner
      theme={theme}
      visibleToasts={1}
      toastOptions={{
        classNames: {
          toast: 'bg-background-primary border-rounded border-primary/30',
          closeButton:
            'bg-primary text-primary-foreground hover:text-primary-foreground/50',
          info: 'bg-accent/100 text-accent-foreground',
          success: 'bg-success text-success-foreground',
          error: 'bg-destructive text-destructive-foreground',
        },
      }}
      {...props}
    />
  )
}

export { Toaster, toast }

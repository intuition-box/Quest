import React from 'react'

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@0xintuition/buildproof_ui'

import type { Triple } from '@routes/app+/new-quest/utils/types'
import { formatTriplesForDisplay } from '@routes/app+/new-quest/utils/formatters'

interface ConfirmationDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  triples: Triple[]
  onConfirm: () => void
  isLoading?: boolean
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  open,
  onOpenChange,
  triples,
  onConfirm,
  isLoading = false,
}) => {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Publish the quest</DialogTitle>
          <DialogDescription>
            These claims will be written to the Intuition graph. Check them, then
            sign the transaction.
          </DialogDescription>
        </DialogHeader>
        <div className="overflow-x-auto">
          <pre className="whitespace-pre-wrap break-all">
            {JSON.stringify(formatTriplesForDisplay(triples), null, 2)}
          </pre>
        </div>
        <Button onClick={onConfirm} disabled={isLoading}>
          {isLoading ? 'Publishing…' : 'Sign and publish'}
        </Button>
      </DialogContent>
    </Dialog>
  )
}

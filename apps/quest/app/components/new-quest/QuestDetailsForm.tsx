import React, { useState } from 'react'

import {
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@0xintuition/buildproof_ui'

import {
  formatDateForInput,
  getTomorrowDate,
} from '@routes/app+/new-quest/utils/formatters'
import type { Domain, Fund } from '@routes/app+/new-quest/utils/types'

interface QuestDetailsFormProps {
  formState: {
    partnerName: string
    questTitle: string
    description: string
    startDate: string
    endDate: string
    totalCashPrize: number
    selectedDomain: number | null
    selectedTicker: string
    image: string
  }
  setters: {
    setPartnerName: (value: string) => void
    setQuestTitle: (value: string) => void
    setDescription: (value: string) => void
    setStartDate: (value: string) => void
    setEndDate: (value: string) => void
    setTotalCashPrize: (value: number) => void
    setSelectedDomain: (value: number | null) => void
    setSelectedTicker: (value: string) => void
    setImage: (value: string) => void
  }
  userAdminDomains: Domain[]
  maxAmount: number
}

export const QuestDetailsForm: React.FC<QuestDetailsFormProps> = ({
  formState,
  setters,
  userAdminDomains,
  maxAmount,
}) => {
  const tomorrow = getTomorrowDate(new Date())
  const minEndDate = formState.startDate
    ? new Date(
        new Date(formState.startDate).getTime() + 7 * 24 * 60 * 60 * 1000,
      )
    : tomorrow

  // The image is referenced by link (the Intuition pin API stores the URL).
  const [imageBroken, setImageBroken] = useState(false)
  const imageUrl = formState.image.trim()
  const imageError =
    imageUrl && !/^https:\/\/\S+$/i.test(imageUrl)
      ? 'Use a public link that starts with https://'
      : imageBroken
        ? 'This link does not load as an image. Check that it is public.'
        : null

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">New quest</h1>
        <p className="mt-1 text-sm text-ib-text">
          Publish this week&apos;s quest. It is written to the Intuition graph and
          listed on the Quests page.
        </p>
      </div>

      <Input
        startAdornment="Partner"
        value={formState.partnerName}
        onChange={(e) => setters.setPartnerName(e.target.value)}
        required
      />

      <Input
        startAdornment="Quest title"
        value={formState.questTitle}
        onChange={(e) => setters.setQuestTitle(e.target.value)}
        required
      />

      <div className="flex flex-col">
        <label className="mb-1">Description</label>
        <Textarea
          value={formState.description}
          onChange={(e) => setters.setDescription(e.target.value)}
          placeholder="Enter a brief description of the quest"
          required
        />
      </div>

      <div className="flex flex-col">
        <label htmlFor="quest-image" className="mb-1">
          Image link (optional)
        </label>
        <Input
          id="quest-image"
          type="url"
          inputMode="url"
          placeholder="https://…/banner.png"
          value={formState.image}
          onChange={(e) => {
            setImageBroken(false)
            setters.setImage(e.target.value)
          }}
          aria-invalid={!!imageError}
          aria-describedby="quest-image-help"
        />
        <p
          id="quest-image-help"
          className={`mt-1 text-xs ${imageError ? 'text-red-400' : 'text-white/50'}`}
        >
          {imageError ??
            'Paste a link to a public image (PNG, JPG, WebP). It is shown as the quest banner.'}
        </p>
        {imageUrl && !imageError && (
          <img
            src={imageUrl}
            alt="Quest banner preview"
            onError={() => setImageBroken(true)}
            className="mt-2 aspect-video w-full max-w-xs rounded-lg object-cover"
          />
        )}
      </div>

      <Input
        type="date"
        startAdornment="Starts"
        value={formState.startDate}
        onChange={(e) => setters.setStartDate(e.target.value)}
        required
        min={formatDateForInput(tomorrow)}
      />

      <Input
        type="date"
        startAdornment="Ends"
        value={formState.endDate}
        onChange={(e) => setters.setEndDate(e.target.value)}
        required
        min={formatDateForInput(minEndDate)}
        disabled={!formState.startDate}
      />

      <Select
        value={formState.selectedDomain?.toString()}
        onValueChange={(value) => {
          setters.setSelectedDomain(parseInt(value))
          setters.setSelectedTicker('')
        }}
      >
        <SelectTrigger>
          <SelectValue placeholder="Domain that funds the reward" />
        </SelectTrigger>
        <SelectContent>
          {userAdminDomains.length > 0 ? (
            userAdminDomains.map((domain) => (
              <SelectItem
                key={domain.domainId}
                value={domain.domainId.toString()}
              >
                {domain.domainName}
              </SelectItem>
            ))
          ) : (
            <SelectItem value="no-domains" disabled>
              No domains available
            </SelectItem>
          )}
        </SelectContent>
      </Select>

      {formState.selectedDomain && (
        <Select
          value={formState.selectedTicker}
          onValueChange={setters.setSelectedTicker}
        >
          <SelectTrigger>
            <SelectValue placeholder="Currency" />
          </SelectTrigger>
          <SelectContent>
            {userAdminDomains
              .find((d) => d.domainId === formState.selectedDomain)
              ?.funds.filter((f: Fund) => parseFloat(f.amount) > 0)
              .map((fund: Fund) => (
                <SelectItem key={fund.ticker} value={fund.ticker}>
                  {fund.ticker}
                </SelectItem>
              )) || (
              <SelectItem value="no-currencies" disabled>
                No currencies available
              </SelectItem>
            )}
          </SelectContent>
        </Select>
      )}

      <Input
        startAdornment="Total reward"
        type="number"
        value={formState.totalCashPrize.toString()}
        onChange={(e) =>
          setters.setTotalCashPrize(
            Math.min(parseFloat(e.target.value), maxAmount),
          )
        }
        placeholder="250"
        required
        endAdornment={formState.selectedTicker}
        max={maxAmount}
        disabled={!formState.selectedDomain || !formState.selectedTicker}
      />
    </div>
  )
}

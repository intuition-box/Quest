import { useEffect, useState } from 'react'

import { useAuth } from '@lib/hooks/useAuth'
import { useNavigate } from '@remix-run/react'
import type { Domain, Fund } from '@routes/app+/new-quest/utils/types'
import { isFormValid } from '@routes/app+/new-quest/utils/validation'

export const useQuestForm = () => {
  const navigate = useNavigate()
  const { authenticated, ready, user, login } = useAuth()

  // Form states
  const [partnerName, setPartnerName] = useState('')
  const [questTitle, setQuestTitle] = useState('')
  const [description, setDescription] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  // Intuition.box Quest default: $250 per quest
  const [totalCashPrize, setTotalCashPrize] = useState(250)
  const [selectedDomain, setSelectedDomain] = useState<number | null>(null)
  const [selectedTicker, setSelectedTicker] = useState<string>('')
  const [showConfirmation, setShowConfirmation] = useState(false)
  const [image, setImage] = useState<string>('')

  // Authentication check
  useEffect(() => {
    if (ready && !authenticated) {
      navigate('/login?redirectTo=/app/new-quest')
    }
  }, [ready, authenticated, navigate])

  const handleTotalCashPrizeChange = (value: number, maxAmount: number) => {
    setTotalCashPrize(Math.min(value, maxAmount))
  }

  const getMaxAmount = (userAdminDomains: Domain[]) => {
    if (!selectedDomain || !selectedTicker) return 0
    const domain = userAdminDomains.find((d) => d.domainId === selectedDomain)
    const fund = domain?.funds.find((f: Fund) => f.ticker === selectedTicker)
    return fund ? parseFloat(fund.amount) : 0
  }

  const validateForm = (totalPrizeAmount: number) => {
    return isFormValid(
      partnerName,
      questTitle,
      description,
      startDate,
      endDate,
      totalCashPrize,
      totalPrizeAmount,
    )
  }

  return {
    formState: {
      partnerName,
      questTitle,
      description,
      startDate,
      endDate,
      totalCashPrize,
      selectedDomain,
      selectedTicker,
      showConfirmation,
      image,
    },
    setters: {
      setPartnerName,
      setQuestTitle,
      setDescription,
      setStartDate,
      setEndDate,
      setTotalCashPrize,
      setSelectedDomain,
      setSelectedTicker,
      setShowConfirmation,
      setImage,
    },
    auth: {
      authenticated,
      ready,
      user,
      login,
    },
    handlers: {
      handleTotalCashPrizeChange,
      getMaxAmount,
      validateForm,
    },
  }
}

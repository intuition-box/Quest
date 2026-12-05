import React, { useEffect, useState } from 'react'

import { useDomainFunds } from '@lib/hooks/useDomainFunds'
import { hashDataToIPFS } from '@lib/utils/ipfs-utils'
import { useNavigate } from '@remix-run/react'
import {
  IpfsAtomInput,
  useAtomCreation,
  type IpfsAtom,
} from '@routes/app+/new-quest/hooks/useAtomCreation'
import { useQuestForm } from '@routes/app+/new-quest/hooks/useQuestForm'
import { useIPFSStorage } from '@routes/app+/new-quest/hooks/useIPFSStorage'
import { usePrizeDistribution } from '@routes/app+/new-quest/hooks/usePrizeDistribution'
import { useTripleCreation } from '@routes/app+/new-quest/hooks/useTripleCreation'
import type {
  Domain,
  Triple,
  TripleToCreate,
} from '@routes/app+/new-quest/utils/types'
import { AdminRoute } from 'app/components/auth/admin-route'
import { ConfirmationDialog } from 'app/components/new-quest/ConfirmationDialog'
import { QuestDetailsForm } from 'app/components/new-quest/QuestDetailsForm'
import { PrizeDistributionForm } from 'app/components/new-quest/PrizeDistributionForm'
import { QUEST_TAG } from 'app/consts'
import type { Hex } from 'viem'


const SubmitQuest = () => {
  const navigate = useNavigate()
  const { domainFunds, isLoading: isLoadingFunds } = useDomainFunds()
  const [userAdminDomains, setUserAdminDomains] = useState<Domain[]>([])
  const [displayTriples, setDisplayTriples] = useState<Triple[]>([])
  const [triplesToCreate, setTriplesToCreate] = useState<TripleToCreate[]>([])
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Custom hooks
  const {
    formState,
    setters,
    auth,
    handlers: { getMaxAmount, validateForm },
  } = useQuestForm()

  const { prizes, totalPrizeAmount, addPrize, removePrize, updatePrize } =
    usePrizeDistribution(formState.totalCashPrize)

  const  storeQuestData  = useIPFSStorage()
  const { createAtomMapping, ensureAtomsExist } = useAtomCreation()
  const { createTriples, writeBatchCreateTriple } = useTripleCreation()

  // Fetch user domains
  useEffect(() => {
    const fetchUserDomains = async () => {
      if (
        !auth.user?.wallet?.address ||
        !domainFunds ||
        domainFunds.length === 0
      )
        return

      try {
        const userAddress = auth.user.wallet.address.toLowerCase()
        const response = await fetch(
          import.meta.env.VITE_ADMIN_API_URL || 'http://217.154.8.211/api/users',
        )
        const userData = await response.json()
        const userInfo = userData.find(
          (u: any) => u.address.toLowerCase() === userAddress,
        )

        if (!userInfo) return

        const adminDomainIds = userInfo.domains
          .filter((d: any) => d.roles.includes('Administration'))
          .map((d: any) => d.domainId)

        const filteredDomains = domainFunds.filter((d) =>
          adminDomainIds.includes(d.domainId),
        )
        setUserAdminDomains(filteredDomains)
      } catch (error) {
        console.error('Error fetching user domains:', error)
      }
    }

    fetchUserDomains()
  }, [auth.user, domainFunds])

  // Handle form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    try {
      // Triples shown in the confirmation dialog
      const displayTriples: Triple[] = [
        {
          subject: formState.questTitle,
          predicate: 'has tag',
          object: QUEST_TAG,
        },
        {
          subject: formState.questTitle,
          predicate: 'starts_on',
          object: formState.startDate,
          displayValue: new Date(formState.startDate).toLocaleDateString(),
        },
        {
          subject: formState.questTitle,
          predicate: 'ends_on',
          object: formState.endDate,
          displayValue: new Date(formState.endDate).toLocaleDateString(),
        },
        {
          subject: formState.questTitle,
          predicate: 'total cash prize',
          object: formState.totalCashPrize,
        },
        ...prizes.map((prize) => ({
          subject: formState.questTitle,
          predicate: prize.name,
          object: prize.amount,
        })),
      ]

      setDisplayTriples(displayTriples)
      setTriplesToCreate([]) // Reset triplesToCreate
      setters.setShowConfirmation(true)
    } catch (error) {
      console.error('Error preparing submission:', error)
      alert(
        error instanceof Error ? error.message : 'Failed to prepare submission',
      )
    }
  }

  // Handle confirmation
  const handleConfirm = async () => {
    if (!auth.authenticated) {
      await auth.login()
      return
    }

    setIsSubmitting(true)
    try {
      // Pin every atom the quest needs
      const questData: IpfsAtomInput = {
        name: formState.questTitle,
        description: formState.description,
      }
      formState.image ? questData.image = formState.image : ''

      // Create the atoms and collect their IPFS hashes
      const atomstoCreate = await Promise.all([
        // Quest
        storeQuestData(questData).then((ipfsHash) => ({
          ipfsHash: ipfsHash,
          role: 'quest',
        })),
        // Starts on (predicate)
        storeQuestData({name: "starts_on"}).then((ipfsHash) => ({
          ipfsHash: ipfsHash,
          role: 'starts_on',
        })),
        // Start date (value)
        storeQuestData({name: new Date(formState.startDate).toLocaleDateString()}).then((ipfsHash) => ({
          ipfsHash: ipfsHash,
          role: 'starts_on_date',
        })),
        // Ends on (predicate)
        storeQuestData({name: "ends_on"}).then((ipfsHash) => ({
          ipfsHash: ipfsHash,
          role: 'ends_on',
        })),
        // End date (value)
        storeQuestData({name: new Date(formState.endDate).toLocaleDateString()}).then((ipfsHash) => ({
          ipfsHash: ipfsHash,
          role: 'ends_on_date',
        })),
        // Total cash prize (predicate)
        storeQuestData({name: "total cash prize"}).then((ipfsHash) => ({
          ipfsHash: ipfsHash,
          role: 'total_cash_prize',
        })),
        // Total cash prize amount (value)
        storeQuestData({name: `${formState.totalCashPrize} ${formState.selectedTicker}`}).then((ipfsHash) => ({
          ipfsHash: ipfsHash,
          role: 'total_cash_prize_amount',
        })),
        // Quest tag: lists the quest in this app
        storeQuestData({ name: QUEST_TAG }).then((ipfsHash) => ({
          ipfsHash: ipfsHash,
          role: 'quest_tag',
        })),
        // Prizes
        ...prizes
          .flatMap((prize, index) => {
            let prizeKey 
            switch (index) {
              case 0:
                prizeKey = 'first_place'
                break
              case 1:
                prizeKey = 'second_place'
                break
              case 2:
                prizeKey = 'third_place'
                break
              default:
                prizeKey = `other_place_${String.fromCharCode(97 + index - 3)}`
            }
        
            return [
              // Prize name (predicate)
              storeQuestData({name: prize.name}).then((ipfsHash) => ({
                ipfsHash: ipfsHash,
                role: prizeKey,
              })),
              // Prize amount (value)
              storeQuestData({name: `${prize.amount} ${formState.selectedTicker}`}).then((ipfsHash) => ({
                ipfsHash: ipfsHash,
                role: `${prizeKey}_amount`,
              })),
            ]
          })
          .flat(),
      ])

      // Map each atom to its role
      const atomMapping = await createAtomMapping(atomstoCreate)

      // Create the missing atoms and get every atom id
      const finalMapping = await ensureAtomsExist(atomMapping)
      // Build the triples from the (bytes32) atom ids
      const triplesToCreate = await createTriples(
        Object.fromEntries(
          Object.entries(finalMapping).map(([role, info]) => [role, info.id]),
        ) as Record<string, Hex>,
      )

      // Create the missing triples in one transaction (waits for the receipt)
      await writeBatchCreateTriple(triplesToCreate)

      setters.setShowConfirmation(false)
      navigate(`/app/quest/${finalMapping['quest'].id}/overview`)
    } catch (error) {
      console.error('Transaction error:', error)
      alert(error instanceof Error ? error.message : 'Transaction failed')
    } finally {
      setIsSubmitting(false)
    }
  }

  // Loading state
  if (!auth.ready || !auth.authenticated) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="animate-spin h-8 w-8 border-4 border-primary border-t-transparent rounded-full"></div>
      </div>
    )
  }

  const maxAmount = getMaxAmount(userAdminDomains)

  return (
    <AdminRoute>
      <form onSubmit={handleSubmit} className="space-y-8">
        <QuestDetailsForm
          formState={formState}
          setters={setters}
          userAdminDomains={userAdminDomains}
          maxAmount={maxAmount}
        />

        <PrizeDistributionForm
          prizes={prizes}
          totalCashPrize={formState.totalCashPrize}
          selectedTicker={formState.selectedTicker}
          onAddPrize={addPrize}
          onRemovePrize={removePrize}
          onUpdatePrize={updatePrize}
          onSubmit={handleSubmit}
          isValid={validateForm(totalPrizeAmount)}
        />

        <ConfirmationDialog
          open={formState.showConfirmation}
          onOpenChange={setters.setShowConfirmation}
          triples={displayTriples}
          onConfirm={handleConfirm}
          isLoading={isSubmitting}
        />
      </form>
    </AdminRoute>
  )
}

export default SubmitQuest

import { useLoaderData } from '@remix-run/react'
import { hashDataToIPFS } from '@lib/utils/ipfs-utils'

import type { IpfsAtom, IpfsAtomInput } from './useAtomCreation'


export const useIPFSStorage = () => {


  const storeQuestData = async (
    questDataInput: IpfsAtomInput,
  ) => {


    const questData: IpfsAtom = {
            '@context': 'https://schema.org/',
            '@type': 'Thing',
            ...questDataInput,
          }

          const { ipfsHash: questHash } = await hashDataToIPFS(
            questData,
          )
          
          return questHash
        }
      
        return storeQuestData
        
      }

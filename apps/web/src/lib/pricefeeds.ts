import { chainlinkEthUsdOracleAbi } from './chainlink-eth-usd-oracle'
import { mainnetClient } from '@/intuition/viem.server'
import { formatUnits } from 'viem'

export async function getEthPrice() {
  const ethPrice = (await mainnetClient.readContract({
    address: '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419',
    abi: chainlinkEthUsdOracleAbi,
    functionName: 'latestAnswer',
  })) as Promise<string>
  return formatUnits(BigInt(await ethPrice), 8)
}

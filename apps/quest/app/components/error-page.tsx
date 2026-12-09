import { Button, Text } from '@0xintuition/buildproof_ui'

import { Logomark } from '@components/brand'
import logger from '@lib/utils/logger'
import { cn } from '@lib/utils/misc'
import { Link, useRouteError } from '@remix-run/react'
import { DISCORD_URL } from '@consts/general'
import { PATHS } from 'app/config/paths'

import NavigationButton from './navigation-link'

const StatusCode = ({ statusCode }: { statusCode: number }) => {
  return (
    <>
      <span className="max-sm:hidden">
        <Text variant="heading1" weight="bold" className="text-9xl">
          {statusCode}
        </Text>
      </span>
      <span className="sm:hidden">
        <Text variant="heading2" weight="bold" className="text-7xl">
          {statusCode}
        </Text>
      </span>
    </>
  )
}

const ErrorPageTitle = ({
  statusCode,
  title,
}: {
  statusCode?: number
  title?: string
}) => {
  if (!title) {
    return <Logomark size={56} className="mb-4 text-white/80" />
  }
  return (
    <>
      <span className="max-sm:hidden">
        <Text variant={statusCode ? 'heading1' : 'heading3'} weight="medium">
          {title}
        </Text>
      </span>
      <span className="sm:hidden">
        <Text variant="heading3" weight="medium">
          {title}
        </Text>
      </span>
    </>
  )
}

export const ErrorPage = ({
  isAtRoot,
  routeName,
  statusCode,
  title,
  description,
}: {
  isAtRoot?: boolean
  routeName: string
  statusCode?: number
  title?: string
  description?: string
}) => {
  const error = useRouteError()
  logger(`ERROR BOUNDARY (${routeName}):`, error)

  const descriptionArray = description
    ? description.split('\n')
    : ['Something went wrong on our side. Refresh the page, or come back in a moment.']
  return (
    <div className="flex h-[100vh] w-full items-center p-6 justify-center gap-12 max-lg:flex-col-reverse max-lg:gap-2 max-md:gap-0">
      <div
        className={cn(
          'flex flex-col max-w-[500px] gap-2 max-lg:items-center max-lg:text-center max-sm:gap-6',
          !statusCode && 'items-center [&>div]:text-center gap-4',
        )}
      >
        <ErrorPageTitle statusCode={statusCode} title={title} />
        <div className="flex flex-col max-lg:text-center">
          {descriptionArray?.map((content, index) => (
            <Text
              variant={statusCode ? 'bodyLarge' : 'headline'}
              className="text-secondary/50"
              key={index}
            >
              {content}
            </Text>
          ))}
        </div>
        <div className="flex gap-6 mt-5 max-sm:flex-col max-sm:w-full">
          {isAtRoot ? (
            <NavigationButton
              reloadDocument={!isAtRoot}
              variant="primary"
              size="lg"
              to={PATHS.ROOT}
            >
              Back to home
            </NavigationButton>
          ) : (
            <Button
              variant="primary"
              size="lg"
              onClick={() => window.location.reload()}
            >
              Refresh
            </Button>
          )}
          <Link to={DISCORD_URL} target="_blank" rel="noreferrer">
            <Button variant="ghost" size="lg" className="rounded-full">
              Ask on Discord
            </Button>
          </Link>
        </div>
      </div>
      {statusCode && <StatusCode statusCode={statusCode} />}
    </div>
  )
}

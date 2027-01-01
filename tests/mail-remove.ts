// The removal of a member on the screen of core
import { expect, findMember, login, openMembers } from '@tinycld/core/e2e-helpers'

type Page = Parameters<typeof login>[0]

/** Signs in as the seeded owner, removes the member and gives their work to `heir`. */
export async function removeMember(
    page: Page,
    member: { email: string; name: string },
    heir: string
) {
    await login(page)
    await openMembers(page)
    await (await findMember(page, member.email)).click()
    await page.getByTestId('member-remove').click()
    await page.getByTestId('member-remove-name').fill(member.name)
    await page.getByTestId('work-give').click()
    await page.getByRole('textbox', { name: 'Find the new owner', exact: true }).fill(heir)
    await page.getByTestId(`heir-${heir}`).click()
    await page.getByTestId('member-remove-confirm').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
}

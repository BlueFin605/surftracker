import { environment } from '../../../environments/environment';
import { openPage } from '../../testing/page';
import { AssistantsPage } from './assistants';

const open = (api: object) => openPage([{ path: 'settings/assistants', component: AssistantsPage }], '/settings/assistants', api);
const ADDRESS = `${environment.apiBaseUrl}/mcp`;

describe('AI assistants', () => {
  type Page = Awaited<ReturnType<typeof open>>;
  const chosen = (page: Page) => ['off', 'read', 'change'].filter((value) => page.get<HTMLInputElement>(`access-${value}`).checked);
  const clipboard = (writeText: jest.Mock) => Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

  it('shows the saved setting', async () => {
    const page = await open({ assistantAccess: jest.fn().mockResolvedValue('read') });
    expect(chosen(page)).toEqual(['read']);
  });

  it('saves a new setting only when Save is pressed', async () => {
    const saveAssistantAccess = jest.fn((access: string) => Promise.resolve(access));
    const page = await open({ assistantAccess: jest.fn().mockResolvedValue('off'), saveAssistantAccess });
    await page.click('access-change');
    expect(saveAssistantAccess).not.toHaveBeenCalled();
    await page.click('save-access');
    expect(saveAssistantAccess).toHaveBeenCalledWith('change');
    expect(page.get('saved').textContent).toBe('Saved.');
    await page.click('access-off');
    expect(page.all('saved')).toHaveLength(0); // Changed since it was saved.
  });

  it('says when saving failed, and when the setting could not be read', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await open({ assistantAccess: jest.fn().mockResolvedValue('off'), saveAssistantAccess: jest.fn().mockRejectedValue(new Error('x')) });
    await page.click('access-read');
    await page.click('save-access');
    expect(page.alert()).toContain('Something went wrong');
    expect(page.all('saved')).toHaveLength(0);
    log.mockRestore();
  });

  it('offers no choice when the setting could not be read, but still shows how to connect', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await open({ assistantAccess: jest.fn().mockRejectedValue(new Error('x')) });
    expect(page.alert()).toContain('Something went wrong');
    expect(page.all('save-access')).toHaveLength(0);
    expect(page.get('mcp-address').textContent).toBe(ADDRESS);
    log.mockRestore();
  });

  it('copies the address, and says so when it cannot', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    clipboard(writeText);
    const page = await open({ assistantAccess: jest.fn().mockResolvedValue('off') });
    expect(page.get('claude-code-command').textContent).toBe(`claude mcp add --transport http surftracker ${ADDRESS}`);
    await page.click('copy-address');
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
    expect(page.get('copied').textContent).toBe('Address copied.');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    writeText.mockRejectedValue(new Error('denied'));
    await page.click('copy-address');
    expect(page.get('copied').textContent).toContain('could not be copied');
    warn.mockRestore();
  });

  it('says what an assistant is sent, what the crew sees and that it cannot delete', async () => {
    const page = await open({ assistantAccess: jest.fn().mockResolvedValue('off') });
    expect(page.get('provider-note').textContent).toContain("crewmates' names and notes, is sent to your AI provider");
    expect(page.text()).toContain('log surfs for you');
    expect(page.text()).not.toContain('not available yet');
    expect(page.text()).toContain('your crew will see what the assistant writes');
    expect(page.text()).toContain('An assistant cannot delete anything.');
    expect(page.text()).not.toContain('ChatGPT');
  });
});

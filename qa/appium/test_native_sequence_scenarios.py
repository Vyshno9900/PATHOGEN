import random
import pytest
from appium.webdriver.common.appiumby import AppiumBy
from appium.webdriver.extensions.android.nativekey import AndroidKey
from selenium.common.exceptions import NoSuchElementException, StaleElementReferenceException
from selenium.webdriver.support.ui import WebDriverWait


def make_scenarios():
    output = []
    alphabet = "ACGT"
    ambiguity = "RYSWKMBDHVN"
    for index in range(300):
        length = 64 + index // 6
        rng = random.Random(97000 + index)
        group = index % 6
        if group == 0:
            name, sequence = "adenine_only", "A" * length
        elif group == 1:
            name, sequence = "cytosine_only", "C" * length
        elif group == 2:
            name, sequence = "alternating_gc", ("GC" * (length // 2)) + ("G" if length % 2 else "")
        elif group == 3:
            name, sequence = "seeded_canonical", "".join(rng.choice(alphabet) for _ in range(length))
        elif group == 4:
            name, sequence = "iupac_ambiguity", "".join(rng.choice(alphabet if rng.random() < 0.8 else ambiguity) for _ in range(length))
        else:
            name, sequence = "lowercase_wrapped", "\n".join(" ".join(rng.choice("acgtu") for _ in range(8)) for _ in range(length // 8)) + " " + "".join(rng.choice("acgtu") for _ in range(length % 8))
        output.append(pytest.param(sequence, id=f"{name}-{index:03d}"))
    return output


@pytest.mark.parametrize("sequence", make_scenarios())
def test_real_native_sequence_analysis(driver, sequence):
    wait = WebDriverWait(driver, 60, poll_frequency=1)

    def find_input_or_wait_for_system_ui(driver):
        wait_buttons = driver.find_elements(AppiumBy.ID, "android:id/aerr_wait")
        if wait_buttons:
            try:
                wait_buttons[0].click()
            except (NoSuchElementException, StaleElementReferenceException):
                pass
            return False
        fields = driver.find_elements(AppiumBy.ACCESSIBILITY_ID, "DNA sequence input")
        return fields[0] if fields else False

    field = wait.until(find_input_or_wait_for_system_ui)
    field.click()
    field.clear()
    field.send_keys(sequence)
    if driver.is_keyboard_shown():
        driver.press_keycode(AndroidKey.BACK)
        wait.until_not(lambda current: current.is_keyboard_shown())
    driver.find_element(AppiumBy.ANDROID_UIAUTOMATOR,
        'new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().description("Submit sequence analysis"))').click()
    normalized = "".join(ch for ch in sequence.upper() if not ch.isspace() and not ch.isdigit()).replace("U", "T")
    metric = f"{len(normalized)} nt"
    metric_element = wait.until(lambda current: current.find_element(
        AppiumBy.ANDROID_UIAUTOMATOR,
        f'new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().text("{metric}"))',
    ))
    assert metric_element.text == metric
    driver.find_element(AppiumBy.ANDROID_UIAUTOMATOR,
        'new UiScrollable(new UiSelector().scrollable(true)).scrollToBeginning(10)')

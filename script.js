const vampire = document.getElementById('vampire');
const feedButton = document.getElementById('feed-button');
const statusText = document.getElementById('status-text');

let isFed = false;
let timeoutId = null; // To manage the timeout

feedButton.addEventListener('click', () => {
    // Clear any existing timeout to reset the effect duration
    if (timeoutId) {
        clearTimeout(timeoutId);
    }

    vampire.classList.add('fed');
    statusText.textContent = "Mmm, delicious cringe!";
    statusText.classList.add('active');
    isFed = true;

    // Set a timeout to revert the state after a few seconds
    timeoutId = setTimeout(() => {
        vampire.classList.remove('fed');
        statusText.textContent = "The vampire hungers again...";
        statusText.classList.remove('active');
        isFed = false;
        timeoutId = null; // Clear the stored timeout ID
    }, 3000); // Revert after 3 seconds
});

// Initial state text
statusText.textContent = "The vampire awaits cringe...";


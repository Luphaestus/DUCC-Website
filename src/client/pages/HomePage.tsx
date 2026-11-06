import { createSignal, onMount, onCleanup, createResource, Show } from "solid-js";
import { apiRequest, clearApiCache } from "@/utils/api";
import { FaSolidCampground, FaSolidUsers } from 'solid-icons/fa';
import { MdFillKayaking } from 'solid-icons/md';
import LabsHero from "@/components/labs/LabsHero";
import LabsSections from "@/components/labs/LabsSections";
import { currentThemeFamily } from "@/utils/theme";

export default function HomePage() {
  const [_, setSlideImages] = createSignal<string[]>([]);
  const [activeLayer, setActiveLayer] = createSignal(0);
  const [layers, setLayers] = createSignal<[string | null, string | null]>([null, null]);
  const [currentIdx, setCurrentIdx] = createSignal(0);
  let slideshowInterval: any;

  const [globals] = createResource(async () => {
    const res = await apiRequest('GET', '/api/globals/MaidenCastleImage,BoathouseImage');
    return {
      maidenCastle: res.res?.MaidenCastleImage?.data || "/api/files/2/download?view=true",
      boathouse: res.res?.BoathouseImage?.data || "/api/files/3/download?view=true"
    };
  });

  onMount(async () => {
    try {
      clearApiCache('/api/slides/images');
      const data = await apiRequest('GET', '/api/slides/images');
      const images = data?.images || [];
      setSlideImages(images);

      if (images.length > 0) {
        const startIdx = Math.floor(Math.random() * images.length);
        setCurrentIdx(startIdx);
        setLayers([images[startIdx], null]);

        slideshowInterval = setInterval(() => {
          const nextIdx = (currentIdx() + 1) % images.length;
          setCurrentIdx(nextIdx);

          const nextLayer = 1 - activeLayer();
          const newLayers: [string | null, string | null] = [...layers()] as [string | null, string | null];
          newLayers[nextLayer] = images[nextIdx];

          setLayers(newLayers);
          setActiveLayer(nextLayer);
        }, 5000);
      }
    } catch (e) {
      console.error("Failed to fetch slides", e);
    }
  });

  onCleanup(() => {
    if (slideshowInterval) clearInterval(slideshowInterval);
  });

  return (
    <div id="home-view" class="view">
      <Show when={currentThemeFamily() === "labs"}>
        <LabsHero />
        <LabsSections
          maidenCastle={globals()?.maidenCastle}
          boathouse={globals()?.boathouse}
        />
      </Show>
      <Show when={currentThemeFamily() !== "labs"}>
      <div class="hero">
        <div class="slideshow-container">
          <div class="slide" classList={{ show: activeLayer() === 0 }} style={{ "--slide-url": layers()[0] ? `url("${layers()[0]}")` : 'none' }}></div>
          <div class="slide" classList={{ show: activeLayer() === 1 }} style={{ "--slide-url": layers()[1] ? `url("${layers()[1]}")` : 'none' }}></div>
        </div>

        <div class="hero-title">
          <h1>Welcome to<br />Durham  University<br />Canoe Club</h1>
          <p>Paddle, Compete, Explore. Connect.</p>
        </div>

        <div class="hero-offer">
          <div class="hero-offer-boxes">
            <div class="hero-offer-box-wrapper">
              <div class="liquid-container hero-offer-box">
                <MdFillKayaking />
                <h3>Weekly Sessions</h3>
                <p>Beginner-friendly trips of the Wear & Tees plus pool sessions.</p>
              </div>
            </div>
            <div class="hero-offer-box-wrapper">
              <div class="liquid-container hero-offer-box">
                <FaSolidCampground />
                <h3>UK & Europe Trips</h3>
                <p>Exciting whitewater adventures year-round.</p>
              </div>
            </div>
            <div class="hero-offer-box-wrapper">
              <div class="liquid-container hero-offer-box">
                <FaSolidUsers />
                <h3>Competitive Teams</h3>
                <p>White Water Racing, Canoe Polo, Slalom & Freestyle.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
      </Show>

      <Show when={currentThemeFamily() !== "labs"}>
      <div class="liquid-container about-us-section">
        <h1>About Us</h1>
        <div class="about-us-para">
          <p>Durham University Canoe Club is one of the most successful university canoe clubs in the country.</p>
          <p>The club has a relaxed and friendly atmosphere. Beginners are always welcome!</p>
          <p>Our boathouse occupies a prime spot by the River Wear at the Maiden Castle sports centre.</p>
          <p>We run weekly sessions on the Wear and Tees, pool training, and whitewater trips across the UK and Europe.</p>
          <p>If you're interested in joining, talk to an exec member or email us. Membership is only £55/year.</p>
          <p>Email: <a href="mailto:canoe.club@durham.ac.uk">canoe.club@durham.ac.uk</a></p>
        </div>
      </div>

      <div class="liquid-container find-us-section">
        <h1>Where to Find Us</h1>
        <p>Our boathouse is located at the Maiden Castle sports centre.</p>
        <div class="find-us-para">
          <iframe
            src="https://www.google.com/maps/embed?pb=!1m14!1m8!1m3!1d4603.299914236021!2d-1.559015!3d54.768541!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x487e87002bb2c4ad%3A0xdaca718450a9120f!2sDurham%20University%20Canoe%20Club!5e0!3m2!1sen!2suk!4v1763136022459!5m2!1sen!2suk"
            width="600" height="450" allowfullscreen={true} loading="lazy"
            referrerpolicy="no-referrer-when-downgrade"></iframe>
        </div>
        <div class="find-us-images">
          <img src={globals()?.maidenCastle} alt="Maiden Castle entrance" />
          <img src={globals()?.boathouse} alt="Path to boathouse" />
        </div>
      </div>
      </Show>
    </div >
  );
}
